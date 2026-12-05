const assert = require('node:assert/strict');
const vscode = require('vscode');

exports.run = async function run() {
  const extensionId = 'cursor-codex-connector.cursor-codex-connector';
  const extension = vscode.extensions.getExtension(extensionId);
  assert.ok(extension, 'Connector must be installed in the test extensions directory');
  await extension.activate();
  assert.equal(extension.isActive, true);
  const commands = await vscode.commands.getCommands();
  for (const command of ['open', 'addRoute', 'manage', 'setupCursor', 'setupCodex', 'testGateway']) {
    assert.ok(commands.includes(`cursorCodex.${command}`), `Missing command ${command}`);
  }
  const manifest = extension.packageJSON.contributes;
  assert.equal(manifest.viewsContainers.activitybar[0].title, '9Router');
  assert.deepEqual(manifest.views.cursorCodexRouter.map(({ name }) => name), ['Connection', 'Model Routes']);
  await vscode.commands.executeCommand('cursorCodex.open');
  const closing = setTimeout(() => {
    void vscode.commands.executeCommand('workbench.action.closeQuickOpen');
  }, 500);
  try {
    await vscode.commands.executeCommand('cursorCodex.manage');
  } finally {
    clearTimeout(closing);
  }
  console.log(`CURSOR_HOST_OK ${extension.id}@${extension.packageJSON.version}; 9Router sidebar opened; Connection and Model Routes registered; manage UI invocation returned`);
};
