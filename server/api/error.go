package api

import "errors"

// Code says what kind of refusal an Error is, so a client can react without
// reading the message. Ended means the run a call was for has stopped or
// finished; Canceled means the caller ended the call itself.
type Code string

const (
	CodeBadRequest Code = "bad_request"
	CodeDenied     Code = "denied"
	CodeNotFound   Code = "not_found"
	CodeConflict   Code = "conflict"
	CodeEnded      Code = "ended"
	CodeCanceled   Code = "canceled"
	CodeInternal   Code = "internal"
)

// ErrStopping is why a call's context was canceled when the server is
// stopping, as opposed to its caller canceling it or hanging up.
var ErrStopping = errors.New("the server is stopping")

// ErrorSchema describes one error code in the manifest.
type ErrorSchema struct {
	Code        Code   `json:"code"`
	Description string `json:"description"`
}

var codes = []ErrorSchema{
	{CodeBadRequest, "The call is malformed: a param is missing, unknown or has the wrong shape. Fix the call; a retry fails the same way."},
	{CodeDenied, "This caller may not make the call: the method is for another caller, or the run is held by another connection."},
	{CodeNotFound, "The method, or something the call names, doesn't exist."},
	{CodeConflict, "The call can't apply to the state things are in now, such as a tool call that already has its result, or a request ID reused for a different call."},
	{CodeEnded, "The run the call is for is stopping or has ended, so it takes no more writes."},
	{CodeCanceled, "The call was ended before it finished, by a cancel frame or because the server is stopping."},
	{CodeInternal, "The server failed. The call may or may not have taken effect; a call with a request ID is safe to send again."},
}

type Error struct {
	Code    Code   `json:"code"`
	Message string `json:"message"`
}

func (e *Error) Error() string {
	return e.Message
}
