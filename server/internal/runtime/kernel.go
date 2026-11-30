package runtime

import (
	"context"
	"encoding/json"
	jsonv2 "encoding/json/v2"

	"github.com/interfaces-lab/nyte/server/blocks/plugin"
	"github.com/interfaces-lab/nyte/server/proto"
)

const ipcServerInfo = "server.info"

type ServerInfo struct {
	Version string `json:"version"`
	HostID  string `json:"hostId,omitempty"`
}

type kernelMethod func(ctx context.Context, r *Runtime, params json.RawMessage) (any, error)

var kernelMethods = map[string]kernelMethod{
	ipcServerInfo:    kernelTyped(ipcServerInfo, (*Runtime).serverInfo),
	ipcProcessStart:  kernelTyped(ipcProcessStart, (*Runtime).startProcess),
	ipcProcessInput:  kernelTyped(ipcProcessInput, (*Runtime).inputProcess),
	ipcProcessResize: kernelTyped(ipcProcessResize, (*Runtime).resizeProcess),
	ipcProcessSignal: kernelTyped(ipcProcessSignal, (*Runtime).signalProcess),
	ipcProcessClose:  kernelTyped(ipcProcessClose, (*Runtime).closeProcess),
}

func kernelTyped[P, R any](name string, handle func(*Runtime, context.Context, P) (R, error)) kernelMethod {
	return func(ctx context.Context, r *Runtime, payload json.RawMessage) (any, error) {
		var params P
		if len(payload) > 0 {
			if err := jsonv2.Unmarshal(payload, &params, jsonv2.RejectUnknownMembers(true)); err != nil {
				return nil, proto.NewError(proto.ErrBadRequest, name+": "+err.Error())
			}
		}
		result, err := handle(r, ctx, params)
		if err != nil {
			return nil, err
		}
		return &result, nil
	}
}

func (r *Runtime) serverInfo(context.Context, proto.Empty) (ServerInfo, error) {
	return r.info, nil
}

type kernelPeer struct{ r *Runtime }

func (p kernelPeer) Notify(m plugin.Message) { p.r.notify(m) }

func (p kernelPeer) Request(ctx context.Context, m plugin.Message) (any, error) {
	method, ok := kernelMethods[m.Method]
	if !ok {
		return nil, proto.NewError(proto.ErrUnknownMethod, "the server has no request "+m.Method)
	}
	return method(ctx, p.r, m.Params)
}
