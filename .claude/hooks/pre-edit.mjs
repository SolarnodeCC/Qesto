#!/usr/bin/env node
/** PreToolUse(Write|Edit|NotebookEdit): blocks edits to secret files and dependencies. */
import { basename } from 'node:path'
import { addContext, block, readInput } from './lib.mjs'

const input = readInput()
const file = (input.tool_input?.file_path ?? input.tool_input?.notebook_path ?? '').replace(/\\/g, '/')
const name = basename(file)

if (/^\.(env|dev\.vars)(\..+)?$/.test(name) && !/\.(example|sample)$/.test(name)) {
  block(`${name} holds secrets, so Claude does not write it. Ask the user to edit it, or use \`wrangler pages secret put\`.`)
}
if (file.includes('node_modules/')) block('do not edit files inside node_modules.')

const notes = []
if (/^wrangler\.(toml|jsonc?)$/.test(name)) {
  notes.push('Wrangler config: secrets go through `wrangler pages secret put`, never [vars].')
}
if (file.includes('.github/workflows/')) {
  notes.push('CI workflow: make sure test gates and the target environment are unchanged unless that is the task.')
}
addContext('PreToolUse', notes)
