package api

type Transport string

const (
	TransportUnix      Transport = "unix"
	TransportTailscale Transport = "tailscale"
)

const (
	OwnerSocket  = "nyte.sock"
	EngineSocket = "engine.sock"
)

type Caller interface {
	schema() CallerSchema
}

type CallerSchema struct {
	Name        string `json:"name"`
	Socket      string `json:"socket"`
	Description string `json:"description"`
}

type Owner struct {
	Transport Transport
}

type Member struct {
	Login string
	Node  string
}

// Engine is the agent engine. Connection tells its connections apart: the one
// that holds a run's claim is the only one that may write to the run.
type Engine struct {
	Connection uint64
}

func (Owner) schema() CallerSchema {
	return CallerSchema{Name: "owner", Socket: OwnerSocket, Description: "the server's owner"}
}

func (Member) schema() CallerSchema {
	return CallerSchema{Name: "member", Description: "a member"}
}

func (Engine) schema() CallerSchema {
	return CallerSchema{Name: "engine", Socket: EngineSocket, Description: "the agent engine"}
}

// callersFor lists who may call a method defined for C. The Caller interface
// itself stands for every caller that has a socket.
func callersFor[C Caller]() []CallerSchema {
	var only C

	if any(only) == nil {
		return []CallerSchema{Owner{}.schema(), Engine{}.schema()}
	}

	return []CallerSchema{only.schema()}
}
