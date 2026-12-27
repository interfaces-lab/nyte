package app

// Version is what server.version answers with.
type Version struct {
	Version  string `json:"version"`
	Revision int    `json:"revision"`
}
