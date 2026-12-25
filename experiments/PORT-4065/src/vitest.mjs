// Browser stand-in for the `vitest` entry point. Test collection, hooks, timeouts, `expect`,
// asymmetric matchers and diffs are Vitest's own published modules (@vitest/runner,
// @vitest/expect, @vitest/utils, chai); only the wiring between them lives here.
import {
	ASYMMETRIC_MATCHERS_OBJECT,
	addCustomEqualityTesters,
	customMatchers,
	GLOBAL_EXPECT,
	getState,
	JestAsymmetricMatchers,
	JestChaiExpect,
	JestExtend,
	setState,
} from '@vitest/expect'
import * as chai from 'chai'

export { afterAll, afterEach, beforeAll, beforeEach, describe, it, suite, test } from '@vitest/runner'
export { chai }
export const assert = chai.assert

chai.use(JestExtend)
chai.use(JestChaiExpect)
chai.use(JestAsymmetricMatchers)

/** Stack of the reader's most recent `expect(…)`. Chained matchers fail later, on a stack with no reader frame. */
export const lastExpect = { stack: undefined }

export const expect = (value, message) => {
	const { stack } = new Error()
	if (stack.includes('reader:///')) lastExpect.stack = stack
	setState({ assertionCalls: getState(expect).assertionCalls + 1 }, expect)
	return chai.expect(value, message)
}
Object.assign(expect, chai.expect, globalThis[ASYMMETRIC_MATCHERS_OBJECT])
expect.getState = () => getState(expect)
expect.setState = (state) => setState(state, expect)
expect.extend = (matchers) => chai.expect.extend(expect, matchers)
expect.addEqualityTesters = (testers) => addCustomEqualityTesters(testers)
Object.defineProperty(globalThis, GLOBAL_EXPECT, { value: expect, writable: true, configurable: true })
setState(
	{
		assertionCalls: 0,
		isExpectingAssertions: false,
		isExpectingAssertionsError: null,
		expectedAssertionsNumber: null,
		expectedAssertionsNumberErrorGen: null,
	},
	expect,
)
expect.extend(customMatchers)

/** Vitest features that need its Node process. Failing loudly beats pretending to support them. */
const unsupported = (name) => () => {
	throw new Error(`${name} is not available in the in-browser runner; run this test with Vitest`)
}
export const vi = new Proxy({}, { get: (_, key) => unsupported(`vi.${String(key)}`) })
expect.poll = unsupported('expect.poll')
