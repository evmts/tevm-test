// Bare-specifier resolution for the docs' imports against this workspace's own packages,
// so the experiment runs the code in this commit rather than an older published build.
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { repo } from './extract.mjs'

const owners = ['test-matchers', 'test-node', 'test-utils'].map((p) => join(repo, 'packages', p))

export const workspace = {
	'@tevm/test-matchers': join(owners[0], 'dist/index.js'),
	'@tevm/test-node': join(owners[1], 'dist/index.js'),
	'@tevm/test-utils': join(owners[2], 'dist/index.js'),
}

/** Directory whose node_modules declares the package, or undefined. */
export function ownerOf(specifier) {
	const name = specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0]
	return owners.find((dir) => existsSync(join(dir, 'node_modules', name)))
}

/** Resolves a transitive dependency by walking from a package that depends on it. */
export function requireFrom(owner, ...chain) {
	let req = createRequire(join(owner, 'package.json'))
	for (const step of chain.slice(0, -1)) req = createRequire(req.resolve(step))
	return req.resolve(chain.at(-1))
}
