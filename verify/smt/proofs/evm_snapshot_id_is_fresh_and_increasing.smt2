;; ==========================================================================
;; Theorem : evm_snapshot_id_is_fresh_and_increasing
;; Suite   : verify/smt/run_smt_suite.py (generated; do not edit by hand)
;; Claim   :
;;   For EVERY node state in which all live snapshot ids are below the counter:
;;   evm_snapshot returns an id that was not live before, keeps all live ids below the
;;   new counter, and the counter strictly grows. A stale id can never alias a new
;;   snapshot.
;; Method  : assert hypotheses and NOT(claim). Expected `unsat`: no
;;           counterexample exists over the whole input space.
;; Modeled TypeScript source and pinned dependencies:
;; --- packages/test-node/src/createTestSnapshotNode.ts (createTestSnapshotNode)
;;   | export const createTestSnapshotNode = (options: TestSnapshotNodeOptions): TestSnapshotNode => {
;;   | 	const client = createTestSnapshotClient(options)
;;   | 	const node = client.transport.tevm as TevmNode<'fork'>
;;   |
;;   | 	return node.extend(() => ({
;;   | 		server: client.server,
;;   | 		saveSnapshots: client.saveSnapshots,
;;   | 	}))
;;   | }
;; --- packages/test-node/src/createTestSnapshotClient.ts (createTestSnapshotClient)
;;   | export const createTestSnapshotClient = <
;;   | 	TCommon extends Common & Chain = Common & Chain,
;;   | 	TAccountOrAddress extends Account | Address | undefined = undefined,
;;   | 	TRpcSchema extends RpcSchema | undefined = TevmRpcSchema,
;;   | >(
;;   | 	options: TestSnapshotClientOptions<TCommon, TAccountOrAddress, TRpcSchema>,
;;   | ): TestSnapshotClient<TCommon, TAccountOrAddress> => {
;;   | 	// Validate fork transport is provided
;;   | 	const forkTransport = options.fork?.transport
;;   | 	if (!forkTransport) {
;;   | 		throw new Error('Fork transport is required in options.fork.transport')
;;   | 	}
;;   |
;;   | 	// Create snapshot manager
;;   | 	const snapshotManager = new SnapshotManager(options.test?.resolveSnapshotPath)
;;   |
;;   | 	// Create TEVM client with cached transport
;;   | 	const autosave = options.test?.autosave ?? 'onRequest'
;;   | 	const client = createMemoryClient({
;;   | 		...options,
;;   | 		fork: {
;;   | 			...options.fork,
;;   | 			// Create a transport with a request function that handles caching
;;   | 			transport: createCachedTransport(forkTransport, snapshotManager, autosave),
;;   | 		},
;;   | 	})
;;   | 	// @ts-expect-error - TODO: fix this, likely in some change we made to yParity inconsistent with view we didn't detect before
;;   | 	const server = createServer(client)
;;   |
;;   | 	let rpcUrl = ''
;;   | 	let serverStarted = false
;;   | 	let stopping: Promise<void> | undefined
;;   |
;;   | 	// Return the extended client
;;   | 	return client.extend(() => ({
;;   | 		server: {
;;   | 			http: server,
;;   | 			get rpcUrl() {
;;   | 				return rpcUrl
;;   | 			},
;;   | 			start: async () => {
;;   | 				if (serverStarted) return
;;   |
;;   | 				return new Promise<void>((resolve, reject) => {
;;   | 					server.once('error', reject)
;;   | 					server.once('listening', resolve)
;;   |
;;   | 					server.listen(0, 'localhost', () => {
;;   | 						const address = server.address() as AddressInfo
;;   | 						rpcUrl = `http://localhost:${address.port}`
;;   | 						serverStarted = true
;;   | 						resolve()
;;   | 					})
;;   | 				})
;;   | 			},
;;   | 			stop: async () => {
;;   | 				if (autosave === 'onStop') await snapshotManager.save()
;;   | 				if (!serverStarted) return
;;   |
;;   | 				// Overlapping calls share one close. Node rejects a second close of the same server.
;;   | 				stopping ??= new Promise<void>((resolve, reject) => {
;;   | 					server.close((err) => {
;;   | 						if (err) {
;;   | 							reject(err)
;;   | 						} else {
;;   | 							serverStarted = false
;;   | 							resolve()
;;   | 						}
;;   | 					})
;;   | 				}).finally(() => {
;;   | 					stopping = undefined
;;   | 				})
;;   | 				await stopping
;;   | 			},
;;   | 		},
;;   | 		saveSnapshots: async (): Promise<void> => {
;;   | 			await snapshotManager.save()
;;   | 		},
;;   | 	}))
;;   | }
;; --- pnpm-lock.yaml (@tevm/node resolved to 1.0.0-rc.151)
;; --- pnpm-lock.yaml (@tevm/actions resolved to 1.0.0-rc.151)
;; ==========================================================================
(set-info :smt-lib-version 2.6)
(set-info :status unsat)
(set-logic QF_AUFLIA)

(declare-const valid (Array Int Bool))   ; snapshots.has(id)
(declare-const counter Int)              ; snapshotIdCounter
(declare-const j Int)
(define-fun inv ((v (Array Int Bool)) (c Int) (i Int)) Bool (=> (select v i) (< i c)))
; @tevm/node addSnapshot: id = counter; snapshots.set(id, ...); counter++
(define-fun newId () Int counter)
(define-fun valid2 () (Array Int Bool) (store valid counter true))
(define-fun counter2 () Int (+ counter 1))

(assert (inv valid counter j))
(assert (inv valid counter counter))
(assert (not
(and (not (select valid newId))
     (select valid2 newId)
     (inv valid2 counter2 j)
     (> counter2 newId))))
(check-sat)
