// Export the new simplified API
export { createTestSnapshotClient } from './createTestSnapshotClient.js'
export { createTestSnapshotNode } from './createTestSnapshotNode.js'
export { createTestSnapshotTransport } from './createTestSnapshotTransport.js'
export { loadFixture } from './loadFixture.js'

// Re-export types for convenience
export type {
	FixtureClient,
	TestOptions,
	TestSnapshotClient,
	TestSnapshotClientOptions,
	TestSnapshotNode,
	TestSnapshotNodeOptions,
	TestSnapshotTransport,
	TestSnapshotTransportOptions,
} from './types.js'
