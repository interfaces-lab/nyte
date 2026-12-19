package chats

import (
	"bytes"
	"encoding/binary"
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

	"github.com/interfaces-lab/nyte/server/internal/id"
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

// FitImage is the image data fitted to what a model takes, for a file a
// client uploads. It is data itself when that fits already, or isn't an image
// that can be scaled.
func FitImage(data []byte) []byte {
	fitted, _, _, err := fitImage(data)
	if err != nil {
		return data
	}
	return fitted
}

// fitImage is data as an image a model takes: as it is when it fits, or
// scaled to fit imageSide a side and encoded as PNG or JPEG within imageSent,
// with a note giving the scale to map its coordinates back. A JPEG it encodes
// again is turned the way its EXIF orientation says, which the new file
// doesn't carry.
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

	orientation := 1
	if mime == "image/jpeg" {
		orientation = jpegOrientation(data)
	}
	scale := min(1, float64(imageSide)/float64(width), float64(imageSide)/float64(height))
	to := image.Pt(max(1, int(math.Round(float64(width)*scale))), max(1, int(math.Round(float64(height)*scale))))
	for {
		if fitted, encoded, ok := encodeWithin(decoded, to, orientation, mime == "image/jpeg"); ok {
			if to.X == width && to.Y == height {
				return fitted, encoded, "", nil
			}
			from, shown := image.Pt(width, height), to
			if orientation >= 5 {
				from, shown = image.Pt(height, width), image.Pt(to.Y, to.X)
			}
			return fitted, encoded, fmt.Sprintf("Scaled from %dx%d to %dx%d; multiply its coordinates by %.2f to map them to the original.", from.X, from.Y, shown.X, shown.Y, float64(width)/float64(to.X)), nil
		}
		if to.X == 1 && to.Y == 1 {
			return nil, "", "", errors.New("it can't be made small enough to send")
		}
		to = image.Pt(max(1, to.X*3/4), max(1, to.Y*3/4))
	}
}

func encodeWithin(decoded image.Image, to image.Point, orientation int, jpegFirst bool) ([]byte, string, bool) {
	scaled := decoded
	if decoded.Bounds().Size() != to || orientation > 1 {
		canvas := image.NewRGBA(image.Rectangle{Max: to})
		draw.CatmullRom.Scale(canvas, canvas.Bounds(), decoded, decoded.Bounds(), draw.Src, nil)
		scaled = oriented(canvas, orientation)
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

// oriented is from turned the way an EXIF orientation of 2 to 8 says to show
// it, and from itself for any other.
func oriented(from *image.RGBA, orientation int) *image.RGBA {
	if orientation < 2 || orientation > 8 {
		return from
	}
	width, height := from.Rect.Dx(), from.Rect.Dy()
	size := image.Pt(width, height)
	if orientation >= 5 {
		size = image.Pt(height, width)
	}
	turned := image.NewRGBA(image.Rectangle{Max: size})
	for y := range height {
		for x := range width {
			var to image.Point
			switch orientation {
			case 2:
				to = image.Pt(width-1-x, y)
			case 3:
				to = image.Pt(width-1-x, height-1-y)
			case 4:
				to = image.Pt(x, height-1-y)
			case 5:
				to = image.Pt(y, x)
			case 6:
				to = image.Pt(height-1-y, x)
			case 7:
				to = image.Pt(height-1-y, width-1-x)
			case 8:
				to = image.Pt(y, width-1-x)
			}
			at, put := from.PixOffset(x, y), turned.PixOffset(to.X, to.Y)
			copy(turned.Pix[put:put+4], from.Pix[at:at+4])
		}
	}
	return turned
}

// jpegOrientation is the EXIF orientation of a JPEG, 1 to 8, and 1 when it
// has none.
func jpegOrientation(data []byte) int {
	for at := 2; at+4 <= len(data) && data[at] == 0xFF; {
		marker := data[at+1]
		if marker == 0xFF {
			at++
			continue
		}
		size := int(binary.BigEndian.Uint16(data[at+2:]))
		// The image itself starts at SOS, and nothing after it is metadata.
		if marker == 0xDA || size < 2 || at+2+size > len(data) {
			break
		}
		if tiff, ok := bytes.CutPrefix(data[at+4:at+2+size], []byte("Exif\x00\x00")); ok && marker == 0xE1 {
			return tiffOrientation(tiff)
		}
		at += 2 + size
	}
	return 1
}

func tiffOrientation(tiff []byte) int {
	if len(tiff) < 8 {
		return 1
	}
	var order binary.ByteOrder = binary.LittleEndian
	if tiff[0] == 'M' {
		order = binary.BigEndian
	}
	first := uint64(order.Uint32(tiff[4:]))
	if first+2 > uint64(len(tiff)) {
		return 1
	}
	entries := tiff[first+2:]
	for range order.Uint16(tiff[first:]) {
		if len(entries) < 12 {
			break
		}
		if order.Uint16(entries) == 0x0112 {
			if found := int(order.Uint16(entries[8:])); found >= 1 && found <= 8 {
				return found
			}
			break
		}
		entries = entries[12:]
	}
	return 1
}
