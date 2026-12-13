import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
test('axis invitation follows newly available axes and survives malformed saved state', () => {
  const classes = new Set();
  let saved = '[]';
  const summary = { setAttribute() {}, classList: { toggle(name, value) { value ? classes.add(name) : classes.delete(name); } } };
  const context = vm.createContext({
    window: {}, axesSummary: summary, axisList: { appendChild() {} },
    document: { createElement() { return {}; } }, escapeHtml: String, drawRadar() {},
    localStorage: { getItem() { return saved; } }, userId: 'test-user',
    AXIS_ORDER: ['rate','clarity','strength','fluency','impression'], profileScreen: { hidden: true },
  });
  vm.runInContext(source.slice(source.indexOf('function renderAxes('), source.indexOf('function drawRadar(')), context);
  const axes = { axes: { rate: { unlocked: true, label: '속도' } }, unlockedCount: 1 };
  context.renderAxes(axes);
  assert.ok(classes.has('has-new-axes'));
  saved = '["rate"]';
  context.renderAxes(axes);
  assert.equal(classes.has('has-new-axes'), false);
  axes.axes.clarity = { unlocked: true, label: '발음·명료도' };
  context.renderAxes(axes);
  assert.ok(classes.has('has-new-axes'));
  saved = '{}';
  assert.doesNotThrow(() => context.renderAxes(axes));
  context.profileScreen.hidden = false;
  context.renderAxes(axes);
  assert.equal(classes.has('has-new-axes'), false);
});
