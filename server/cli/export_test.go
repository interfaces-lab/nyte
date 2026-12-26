package cli

import "context"

func StopOnSignal() (context.Context, context.CancelFunc) { return stopOnSignal(stopSignals...) }

var (
	BuildOf          = buildOf
	DrawQR           = drawQR
	BuildServerPath  = buildServerPath
	NewestNVMNodeBin = newestNVMNodeBin
)
