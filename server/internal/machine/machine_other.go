//go:build !darwin

package machine

func Name() string { return hostName() }
