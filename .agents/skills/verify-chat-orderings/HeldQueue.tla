---- MODULE HeldQueue ----
EXTENDS Naturals, Sequences

\* A steer and an ordinary queued message are waiting when the first attempt
\* fails. A single background report can arrive on either side of Claim or Take.
\* Finish starts before its write commits, so Stop can still win.
CONSTANTS KeepHold, LetReportJoin, HonorStop, PreferSteers

VARIABLES run, held, steer, queued, report, trace

Init ==
  /\ run = "first"
  /\ held = FALSE
  /\ steer = "waiting" /\ queued = "waiting" /\ report = "absent"
  /\ trace = <<>>

Quota ==
  /\ run = "first"
  /\ run' = "failed" /\ held' = TRUE
  /\ UNCHANGED <<steer, queued, report>>
  /\ trace' = Append(trace, "quota")

Retry ==
  /\ run = "failed"
  /\ run' = "queued" /\ held' = (held /\ KeepHold)
  /\ UNCHANGED <<steer, queued, report>>
  /\ trace' = Append(trace, "retry")

Report ==
  /\ run \in {"queued", "running"} /\ report = "absent"
  /\ report' = "waiting"
  /\ UNCHANGED <<run, held, steer, queued>>
  /\ trace' = Append(trace, "report")

Join ==
  /\ steer' = IF held THEN steer ELSE "joined"
  /\ report' = IF report = "waiting" /\ (~held \/ LetReportJoin) THEN "joined" ELSE report
  /\ UNCHANGED <<held, queued>>

Claim ==
  /\ run = "queued" /\ run' = "running" /\ Join
  /\ trace' = Append(trace, "claim")

Take ==
  /\ run = "running" /\ trace[Len(trace)] # "take"
  /\ UNCHANGED run /\ Join
  /\ trace' = Append(trace, "take")

Finish ==
  /\ run = "running"
  /\ run' = "finishing"
  /\ UNCHANGED <<held, steer, queued, report>>
  /\ trace' = Append(trace, "finish")

Stop ==
  /\ run \in {"queued", "running", "finishing"}
  /\ run' = IF run = "finishing" /\ ~HonorStop THEN "completed" ELSE "stopped"
  /\ UNCHANGED <<held, steer, queued, report>>
  /\ trace' = Append(trace, "stop")

Commit ==
  /\ run = "finishing" /\ run' = "completed"
  /\ UNCHANGED <<held, steer, queued, report>>
  /\ trace' = Append(trace, "commit")

Deliver ==
  /\ run \in {"stopped", "completed"}
  /\ run' = "delivered" /\ held' = FALSE
  /\ steer' = "next"
  /\ queued' = IF PreferSteers THEN "waiting" ELSE "next"
  /\ report' = IF report = "waiting" THEN "next" ELSE report
  /\ trace' = Append(trace, "deliver")

Next == Quota \/ Retry \/ Report \/ Claim \/ Take \/ Finish \/ Stop \/ Commit \/ Deliver

OwnersWait == run \notin {"first", "delivered"} => held /\ steer = "waiting" /\ queued = "waiting"
ReportJoins == (Len(trace) > 0 /\ trace[Len(trace)] \in {"claim", "take"}) => report # "waiting"
StopWins == (Len(trace) > 0 /\ trace[Len(trace)] = "stop") => run = "stopped"
SteersFirst == run = "delivered" => ~held /\ steer = "next" /\ queued = "waiting" /\ report # "waiting"
====
