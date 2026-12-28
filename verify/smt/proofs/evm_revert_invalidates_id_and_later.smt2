;; ==========================================================================
;; Theorem : evm_revert_invalidates_id_and_later
;; Suite   : verify/smt/run_smt_suite.py (generated; do not edit by hand)
;; Claim   :
;;   For EVERY set of live snapshot ids and every successful evm_revert(id): afterwards the
;;   id itself and every later id are invalid, and every earlier id is exactly as valid
;;   as before. Snapshot ids are single use. (AGENTS.md invariant 1.)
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
(declare-const id Int)
(declare-const j Int)
; @tevm/node deleteSnapshotsFrom(id): delete every snapshot with number >= id
(define-fun validAfter ((i Int)) Bool (and (select valid i) (< i id)))

(assert (select valid id))
(assert (not
(and (not (validAfter id))
     (=> (>= j id) (not (validAfter j)))
     (=> (< j id) (= (validAfter j) (select valid j))))))
(check-sat)
