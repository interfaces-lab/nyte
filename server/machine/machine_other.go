//go:build !darwin

package machine

// Name is what the owner calls the machine: its host name without the domain.
func Name() string { return hostName() }
