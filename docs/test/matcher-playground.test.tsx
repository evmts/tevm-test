import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { toBeHex } from '../../packages/test-matchers/src/matchers/utils/toBeHex'
import { MatcherPreview } from '../src/components/MatcherPlayground'

const received = '0x1234abcd'
function preview(size: string) {
	return renderToStaticMarkup(
		<MatcherPreview matcher="toBeHex" received={received} expected="" strict exact={false} size={size} />,
	)
}

test.each(['-1', '1.5', 'x', '9007199254740992'])('invalid size %s has no assertion or matcher verdict', (size) => {
	const markup = preview(size)
	expect(markup).toContain('id="tevm-pg-size-error"')
	expect(markup).not.toContain('tevm-playground-result-fail')
	expect(markup).toContain('Enter a non-negative whole number of bytes.')
	expect(markup).not.toMatch(/expect\(|PASS|FAIL/)
})

test.each(['4', '3', '0', ''])('size "%s" shows the assertion and the actual matcher verdict', (size) => {
	const text = preview(size)
		.replace(/<[^>]+>/g, '')
		.replaceAll('&quot;', '"')
	const options = size ? { size: Number(size) } : undefined
	expect(text).toContain(`expect("${received}").toBeHex(${size ? `{ size: ${size} }` : ''})`)
	expect(text).toContain(toBeHex(received, options).pass ? 'PASS' : 'FAIL')
	expect(text).not.toContain('Enter a non-negative')
})
