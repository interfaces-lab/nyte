package chats

import (
	"bytes"
	"errors"
	"fmt"
	"image"
	_ "image/gif" // Decodes GIF images a tool returns.
	"image/jpeg"
	"image/png"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"uuid"

	"golang.org/x/image/draw"
	_ "golang.org/x/image/webp" // Decodes WebP images a tool returns.

	"github.com/interfaces-lab/nyte/server/id"
)

const (
	// ResultImages is how many images one tool result carries.
	ResultImages = 8
	// ImageBytes is the most bytes of an image a tool may return.
	ImageBytes = 20 << 20

	// An image a model is sent fits imageSide pixels a side and imageSent
	// bytes, which are 4.5 MB in base64, as the old host prepared them.
	imageSide = 2000
	imageSent = (4608 << 10) / 4 * 3
	// imagePixels is the most pixels an image may have to be scaled.
	imagePixels = 100_000_000
)

var imageExtensions = map[string]string{"image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp"}

// ImageType is the media type of the image data starts with, when it is one
// a model takes: PNG, JPEG, GIF or WebP. It is empty for anything else.
func ImageType(data []byte) string {
	sniffed := http.DetectContentType(data)
	if _, ok := imageExtensions[sniffed]; ok {
		return sniffed
	}
	return ""
}

// Image keeps an image the call returned for its result, where the model sees
// it and a client shows it. A call made inside another gives its images to
// that call's result, and said is then a line for its text saying so. The
// error says why the image was left out.
func (t *ToolCall) Image(data []byte, name string) (said string, err error) {
	holder := t
	if t.parent != nil {
		holder = t.parent
	}
	if holder.direct {
		return "", errors.New("tools.run answers with text only")
	}

	t.chats.mu.Lock()
	full := holder.imaged >= ResultImages
	if !full {
		holder.imaged++
	}
	t.chats.mu.Unlock()
	if full {
		return "", fmt.Errorf("a result carries at most %d images", ResultImages)
	}

	kept, err := t.chats.keepImage(t.run.Chat, data, name)
	t.chats.mu.Lock()
	defer t.chats.mu.Unlock()
	if err != nil {
		holder.imaged--
		return "", err
	}
	holder.images = append(holder.images, kept)
	if t.parent != nil {
		return "[The image goes to the model with the result of the call this one ran inside.]", nil
	}
	return "", nil
}

// keepImage saves an image under Outputs as a file part, fitted to what a
// model takes. A part whose image was scaled says so in its text.
func (c *Chats) keepImage(chat id.Chat, data []byte, name string) (Part, error) {
	if c.Outputs == "" {
		return Part{}, errors.New("the server has no folder to keep images in")
	}
	if len(data) > ImageBytes {
		return Part{}, fmt.Errorf("it is %.1f MB, and a tool may return images of up to %d MB", float64(len(data))/(1<<20), ImageBytes>>20)
	}
	fitted, mime, note, err := fitImage(data)
	if err != nil {
		return Part{}, err
	}

	stem := strings.TrimSuffix(filepath.Base(name), filepath.Ext(name))
	if stem == "" || stem == "." || stem == ".." || stem == string(filepath.Separator) || strings.ContainsRune(stem, 0) {
		stem = "image"
	}
	named := stem + imageExtensions[mime]
	folder := filepath.Join(c.Outputs, chat.String(), uuid.NewV7().String())
	if made := os.MkdirAll(folder, 0o700); made != nil {
		return Part{}, made
	}
	path := filepath.Join(folder, named)
	file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600) //nolint:gosec // G304: path is a new file under Outputs named by a parsed chat ID, a new UUID and a leaf name.
	if err != nil {
		return Part{}, err
	}
	_, err = file.Write(fitted)
	if err == nil {
		err = file.Sync()
	}
	if closed := errors.Join(err, file.Close()); closed != nil {
		return Part{}, closed
	}
	return Part{Type: PartFile, Path: path, Name: named, Mime: mime, Size: int64(len(fitted)), Text: note}, nil
}

// fitImage is data as an image a model takes: as it is when it fits, or
// scaled to fit imageSide a side and encoded as PNG or JPEG within imageSent,
// with a note giving the scale to map its coordinates back.
func fitImage(data []byte) (fitted []byte, mime, note string, err error) {
	mime = ImageType(data)
	if mime == "" {
		return nil, "", "", errors.New("it isn't a PNG, JPEG, GIF or WebP image")
	}
	config, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		return nil, "", "", fmt.Errorf("it can't be read as %s: %w", mime, err)
	}
	width, height := config.Width, config.Height
	if width <= imageSide && height <= imageSide && len(data) <= imageSent {
		return data, mime, "", nil
	}
	if width*height > imagePixels {
		return nil, "", "", fmt.Errorf("it is %dx%d, and an image is scaled only up to %d million pixels", width, height, imagePixels/1_000_000)
	}
	decoded, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, "", "", fmt.Errorf("it can't be read as %s: %w", mime, err)
	}

	scale := min(1, float64(imageSide)/float64(width), float64(imageSide)/float64(height))
	to := image.Pt(max(1, int(math.Round(float64(width)*scale))), max(1, int(math.Round(float64(height)*scale))))
	for {
		if fitted, encoded, ok := encodeWithin(decoded, to, mime == "image/jpeg"); ok {
			if to.X == width && to.Y == height {
				return fitted, encoded, "", nil
			}
			return fitted, encoded, fmt.Sprintf("Scaled from %dx%d to %dx%d; multiply its coordinates by %.2f to map them to the original.", width, height, to.X, to.Y, float64(width)/float64(to.X)), nil
		}
		if to.X == 1 && to.Y == 1 {
			return nil, "", "", errors.New("it can't be made small enough to send")
		}
		to = image.Pt(max(1, to.X*3/4), max(1, to.Y*3/4))
	}
}

func encodeWithin(decoded image.Image, to image.Point, jpegFirst bool) ([]byte, string, bool) {
	scaled := decoded
	if decoded.Bounds().Size() != to {
		canvas := image.NewRGBA(image.Rectangle{Max: to})
		draw.CatmullRom.Scale(canvas, canvas.Bounds(), decoded, decoded.Bounds(), draw.Src, nil)
		scaled = canvas
	}

	// A quality of 0 is PNG.
	qualities := []int{0, 80, 70, 55, 40}
	if jpegFirst {
		qualities = []int{80, 70, 55, 40, 0}
	}
	var encoded bytes.Buffer
	for _, quality := range qualities {
		encoded.Reset()
		mime, err := "image/png", error(nil)
		if quality == 0 {
			err = png.Encode(&encoded, scaled)
		} else {
			mime, err = "image/jpeg", jpeg.Encode(&encoded, scaled, &jpeg.Options{Quality: quality})
		}
		if err == nil && encoded.Len() <= imageSent {
			return encoded.Bytes(), mime, true
		}
	}
	return nil, "", false
}
