---- MODULE DraftRows ----
EXTENDS Naturals
\* One New Chat in the sidebar, from the draft's send to the host's own row. The draft and the chat
\* it starts have separate ids; claimChat gives the draft its chat's id before the send.
\* MatchClaimedChat: the host's row stays hidden while a listed draft claims its chat. FALSE compares
\*   the chat's id with the draft's own id, which never match.
\* PublishClaim: the sidebar learns the claimed chat at the claim. FALSE leaves it to the debounce.
\* PublishForget: the sidebar drops a forgotten draft at once. FALSE leaves it to the debounce.
\* KeepDraftWhileStarting: the draft row stays listed while it starts the chat.
CONSTANTS MatchClaimedChat, PublishClaim, PublishForget, KeepDraftWhileStarting

\* rowDraft and rowClaim are what the sidebar last read: whether it lists the draft, and whether
\* that draft names its chat.
VARIABLES draft, claimed, created, listed, inflight, rowDraft, rowClaim

vars == <<draft, claimed, created, listed, inflight, rowDraft, rowClaim>>

Drafts == {"none", "editing", "starting", "failed"}

Init ==
  /\ draft = "editing" /\ claimed = FALSE /\ created = FALSE /\ listed = FALSE
  /\ inflight = FALSE /\ rowDraft = TRUE /\ rowClaim = FALSE

\* handleSubmit claims the chat, then calls chats.create. Try Again keeps the claimed chat.
Send ==
  /\ draft \in {"editing", "failed"}
  /\ draft' = "starting" /\ claimed' = TRUE /\ inflight' = TRUE
  /\ rowClaim' = (rowClaim \/ PublishClaim)
  /\ UNCHANGED <<created, listed, rowDraft>>
\* chats.create reaches the host while the draft starts it, or after the user deleted the draft.
HostCreates ==
  /\ inflight /\ ~created /\ created' = TRUE
  /\ UNCHANGED <<draft, claimed, listed, inflight, rowDraft, rowClaim>>
\* The chat list arrives on its own schedule, before or after chats.send answers.
Listed ==
  /\ created /\ ~listed /\ listed' = TRUE
  /\ UNCHANGED <<draft, claimed, created, inflight, rowDraft, rowClaim>>
\* chats.send answered: the draft is forgotten and its pane shows the chat, in one render.
Promote ==
  /\ draft = "starting" /\ created
  /\ draft' = "none" /\ inflight' = FALSE
  /\ rowDraft' = (rowDraft /\ ~PublishForget)
  /\ UNCHANGED <<claimed, created, listed, rowClaim>>
\* chats.create or chats.send failed: the draft stays with its failure, though its chat may exist.
Fail ==
  /\ draft = "starting" /\ draft' = "failed" /\ inflight' = FALSE
  /\ UNCHANGED <<claimed, created, listed, rowDraft, rowClaim>>
\* The trash button on the draft row, at any time.
Delete ==
  /\ draft # "none" /\ draft' = "none"
  /\ rowDraft' = (rowDraft /\ ~PublishForget)
  /\ UNCHANGED <<claimed, created, listed, inflight, rowClaim>>
\* The debounce ends and the sidebar reads the drafts as they are.
Publish ==
  /\ rowDraft' = (draft # "none") /\ rowClaim' = claimed
  /\ UNCHANGED <<draft, claimed, created, listed, inflight>>

Next == Send \/ HostCreates \/ Listed \/ Promote \/ Fail \/ Delete \/ Publish

DraftRowShown == rowDraft /\ (KeepDraftWhileStarting \/ draft # "starting")
HostRowShown == listed /\ ~(MatchClaimedChat /\ rowDraft /\ rowClaim)
Rows == (IF DraftRowShown THEN 1 ELSE 0) + (IF HostRowShown THEN 1 ELSE 0)

TypeOK ==
  /\ draft \in Drafts /\ claimed \in BOOLEAN /\ created \in BOOLEAN /\ listed \in BOOLEAN
  /\ inflight \in BOOLEAN /\ rowDraft \in BOOLEAN /\ rowClaim \in BOOLEAN
NoDoubleRow == Rows <= 1
\* A chat the user has sent, or the host lists, always has a row.
NoVanishedChat == (draft # "none" \/ listed) => Rows = 1
\* Once the draft is gone, its row is too: the row shown is the chat its pane selects.
NoStaleDraft == draft = "none" => ~DraftRowShown
====
