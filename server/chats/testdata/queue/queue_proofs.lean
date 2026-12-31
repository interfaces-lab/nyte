import «queue»

namespace GoLean.«nyte/queue».Proofs

theorem holds : Laws.holds := by
  intro kind events owner noDelivery
  have held : Step kind Waiting Quota = Held := by
    rcases owner with rfl | rfl <;> decide
  rw [held]
  induction events with
  | nil => rfl
  | cons event rest ih =>
    have skip : event ≠ Deliver := fun h => noDelivery (by simp [h])
    have stays : Step kind Held event = Held := by
      unfold Deliver at skip
      simp [Step, Held, skip]
    rw [List.foldl_cons, stays]
    exact ih (fun h => noDelivery (List.mem_cons_of_mem _ h))

theorem reportJoins : Laws.reportJoins := by
  intro event joins
  rcases joins with rfl | rfl <;> decide

theorem delivery : Laws.delivery := by
  unfold Laws.delivery
  decide

theorem once : Laws.once := by
  intro kind place events left
  induction events with
  | nil => rfl
  | cons event rest ih =>
    have stays : Step kind place event = place := by
      rcases left with rfl | rfl | rfl <;> rfl
    rw [List.foldl_cons, stays]
    exact ih

theorem reportPath : Laws.reportPath := by
  intro events noDelivery
  induction events with
  | nil => simp
  | cons event rest ih =>
    have skip : event ≠ Deliver := fun h => noDelivery (by simp [h])
    rw [List.foldl_cons]
    by_cases joins : event = Claim ∨ event = Take
    · rw [reportJoins event joins, once Report Joined rest (Or.inl rfl)]
      rcases joins with rfl | rfl <;> simp
    · have waits : Step Report Waiting event = Waiting := by
        unfold Deliver at skip
        unfold Claim Take at joins
        simp only [not_or] at joins
        simp [Step, Waiting, Report, skip, joins.1, joins.2]
      rw [waits, ih (fun h => noDelivery (List.mem_cons_of_mem _ h))]
      simp only [not_or] at joins
      simp [Ne.symm joins.1, Ne.symm joins.2]

end GoLean.«nyte/queue».Proofs
