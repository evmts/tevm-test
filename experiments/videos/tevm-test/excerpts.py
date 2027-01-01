"""Short project excerpts (MIT, evmts/tevm-test) shown on screen.

check.py --source CHECKOUT confirms that each excerpt is verbatim and starts at the stated line.
Tabs are drawn as two spaces.
"""

COMMIT = "d66ff5dbbb1fb6208fecac83239ecde7b9816fdf"


class Excerpt:
    def __init__(self, path, line, code):
        self.path, self.line, self.raw = path, line, code.strip("\n").split("\n")
        indent = min(len(s) - len(s.lstrip("\t")) for s in self.raw if s)
        self.lines = [s[indent:].replace("\t", "  ") for s in self.raw]
        self.source = f"Source: {path.split('/')[-1]}, line {line}"


NODE = "packages/test-node/src/"
EXCERPTS = {
    "assertion": Excerpt("packages/test-matchers-integration/src/matchers/events/toEmit.spec.ts", 45, """
		it('should pass with correct arguments', async () => {
			await expect(client.tevmContract(contract.write.set(100n)))
				.toEmit(contract, 'ValueSet')
				.withEventArgs(100n)
		})
"""),
    "gate": Excerpt(NODE + "internal/isCachedJsonRpcMethod.ts", 90, """
		case 'eth_getBlockByNumber':
			return isStaticBlockTag(params[0])
"""),
    "key": Excerpt(NODE + "internal/ethMethodToCacheKey.ts", 94, """
		const params = selector ? (selector as CacheKeyParamsSelector<TMethod>)(req) : []
		return JSON.stringify([req.jsonrpc, req.method, ...params])
"""),
    "transport": Excerpt(NODE + "snapshot/createCachedTransport.ts", 35, """
			if (!isCachedJsonRpcMethod(params)) return request(params, options)

			// Generate cache key
			const cacheKey = ethMethodToCacheKey(params.method)(params)

			// Check if we have a cached response
			if (snapshotManager.has(cacheKey)) return snapshotManager.get(cacheKey)

			// Otherwise fetch and cache the response
			const response = await request(params, options)
			snapshotManager.set(cacheKey, response)

			if (autosave === 'onRequest') await snapshotManager.save()
"""),
    "write": Excerpt(NODE + "snapshot/SnapshotManager.ts", 112, """
		try {
			await fsPromises.writeFile(tempPath, content, 'utf-8')
			await fsPromises.rename(tempPath, this.snapshotPath)
		} catch (error) {
			// Never leave a partial temp file next to the snapshot when the atomic swap fails.
			await fsPromises.rm(tempPath, { force: true })
			throw error
		}
"""),
    "eth_call": Excerpt(NODE + "internal/isCachedJsonRpcMethod.ts", 74, """
		case 'eth_call':
			return false
"""),
}
