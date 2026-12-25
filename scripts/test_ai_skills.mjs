import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const [skillsSource, appSource, index] = await Promise.all([
  readFile(new URL('../assets/js/ai-skills.js', import.meta.url), 'utf8'),
  readFile(new URL('../assets/js/app.js', import.meta.url), 'utf8'),
  readFile(new URL('../index.html', import.meta.url), 'utf8'),
]);
const sandbox = { console };
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(skillsSource, sandbox, { filename: 'ai-skills.js' });
const api = sandbox.AOPSkills;
assert.ok(api, 'built-in skill registry initializes');

const definitionsStart = appSource.indexOf('var Dx=');
const definitionsEnd = appSource.indexOf('var M2=', definitionsStart);
assert.ok(definitionsStart >= 0 && definitionsEnd > definitionsStart, 'core tool registry is discoverable');
const offered = [...new Set([...appSource.slice(definitionsStart, definitionsEnd).matchAll(/name:"([a-z0-9_]+)"/g)].map((m) => m[1]))];
const skills = api.list();
assert.equal(skills.length, 5, 'the prepared starter gallery has five skills');
assert.equal(api.starters().length, skills.length);
for (const skill of skills) {
  assert.ok(/^[a-z0-9][a-z0-9-]*$/.test(skill.id), `safe stable id: ${skill.id}`);
  const activation = api.activate(skill.prompt, offered);
  assert.equal(activation?.id, skill.id, `starter activates ${skill.id}`);
  assert.ok(activation.tools.every((tool) => offered.includes(tool)), `${skill.id} uses only registered LaLaMoz tools`);
  assert.match(api.activationBlock(activation), new RegExp(skill.title));
}
assert.equal(api.activate('سلام، فقط یه سؤال عمومی دارم', offered), null, 'ordinary chat does not activate an agent skill');
assert.equal(api.activate(skills[0].prompt, ['create_goal']), null, 'missing required tools disable a skill instead of pretending');
assert.equal(api.discover('سلام').filter((x) => x.matched).length, 0);

const skillIndex = index.indexOf('assets/js/ai-skills.js');
const appScript = index.match(/<script src="\.\/assets\/js\/app\.js\?v=\d+"/);
const appIndex = appScript ? index.indexOf(appScript[0]) : -1;
const fastChatIndex = index.indexOf('<script src="./assets/js/ai-fast-chat.js?v=14"');
assert.ok(skillIndex >= 0 && skillIndex < appIndex && appIndex < fastChatIndex, 'registry loads before UI and AI request routing');
assert.ok(appSource.includes('if(allowed&&!allowed.includes(t))'), 'tool executor rejects calls outside the active skill');
assert.ok(appSource.includes('Zx(p.function.name,k,n,skill&&skill.tools)'), 'the skill allowlist reaches real tool execution');
console.log('AI skills: progressive discovery, tool allowlists, starters and safe activation passed');
