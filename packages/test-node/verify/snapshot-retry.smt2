; Run with z3 packages/test-node/verify/snapshot-retry.smt2
; One arbitrary key in SnapshotManager.write, after save() has captured each
; batch. Assume serial execution in call order and atomic success or failure.
; The TypeScript queue and filesystem are exercised in SnapshotManager.queue.spec.ts.
;
; Label each edit by its save-call number, starting at 1. A batch contains
; at most one final edit per key. Disk label 0 denotes the original file
; entry (possibly absent). Retry label 0 denotes no pending edit.
(set-logic QF_AUFLIA)
(define-sort Times () (Array Int Int)) ; writer -> call number

; History specification: an edit commits at the first successful save by
; that writer at or after its call. Among edits committing together, the
; latest wins. Thus the only possible pending winner for a writer is its
; latest edit, and only if it is newer than its last successful save.
(define-fun invariant ((next Int) (edits Times) (successes Times) (retries Times)
                       (disk Int) (winner Int) (i Int)) Bool
  (let ((e (select edits i)) (s (select successes i)))
    (and (<= 0 e) (< e next) (<= 0 s) (< s next)
         (= (select retries i) (ite (> e s) e 0))
         (= disk winner))))

(declare-const observer Int)
(define-fun empty () Times ((as const Times) 0))

; Base case: no edits or successes, no retries, original file.
(push)
(assert (not (invariant 1 empty empty empty 0 0 observer)))
(set-info :status unsat)
(check-sat)
(pop)

(declare-const t Int)
(declare-const writer Int)
(declare-const edits Times)
(declare-const successes Times)
(declare-const retries Times)
(declare-const disk Int)
(declare-const winner Int)
(declare-const edited Bool)
(declare-const ok Bool)

; The induction hypothesis for all writers is needed only at these two.
; The observer may equal the active writer or be any other writer.
(assert (invariant t edits successes retries disk winner writer))
(assert (invariant t edits successes retries disk winner observer))

; History step, independent of the retry map. A success commits a new
; winner exactly when an edit occurred since the writer's prior success.
(define-fun edits2 () Times (ite edited (store edits writer t) edits))
(define-fun successes2 () Times (ite ok (store successes writer t) successes))
(define-fun winner2 () Int
  (let ((latest (select edits2 writer)))
    (ite (and ok (> latest (select successes writer))) latest winner)))

; Implementation step: overlay this batch on the writer's retry map,
; merge into the current file on success, clear only after success.
(define-fun pending () Int (ite edited t (select retries writer)))
(define-fun disk2 () Int (ite (and ok (distinct pending 0)) pending disk))
(define-fun retries2 () Times (store retries writer (ite ok 0 pending)))

; Feasibility witness: writer failed at 1, observer wrote at 2, then
; writer retries without a new edit at 3 and its earlier edit wins.
(push)
(assert (and (= t 3) (= (select edits writer) 1) (= (select successes writer) 0)
             (= (select edits observer) 2) (= (select successes observer) 2)
             (= disk 2) (not edited) ok (= disk2 1)))
(set-info :status sat)
(check-sat)
(pop)

; Induction step: no counterexample for any writer, key or call number.
(assert (not (invariant (+ t 1) edits2 successes2 retries2 disk2 winner2 observer)))
(set-info :status unsat)
(check-sat)
