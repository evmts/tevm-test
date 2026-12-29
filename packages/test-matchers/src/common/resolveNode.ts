import { createTevmNode, type TevmNode } from '@tevm/node'
import type { Client } from 'viem'

const isTevmNode = (value: unknown): value is TevmNode =>
	typeof value === 'object' &&
	value !== null &&
	'getVm' in value &&
	typeof value.getVm === 'function' &&
	'getTxPool' in value &&
	typeof value.getTxPool === 'function'

/** Both a TEVM client and its decorated node expose request. Forking either would lose local state. */
export const resolveNode = (client: Client | TevmNode): TevmNode => {
	if (isTevmNode(client)) return client
	const { transport } = client
	if (transport?.type === 'tevm') {
		const { tevm } = transport
		if (isTevmNode(tevm)) return tevm
	}
	return createTevmNode({ fork: { transport: client } })
}
