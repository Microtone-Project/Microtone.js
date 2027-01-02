// The browser's right-click menu (src/ui/nativemenu.js): kept on a field that is
// typed in and on selected text, closed everywhere else, and never looked at
// where a view has answered the click itself.

import { test } from "node:test";
import assert from "node:assert/strict";

import { keepsNativeMenu, holdNativeMenu } from "../../src/ui/nativemenu.js";

/** An element inside `field` (itself by default): what closest() finds. */
const at = (field) => ({ closest: () => field });
const input = (type, more = {}) => at({ tagName: "INPUT", type, disabled: false, ...more });
const NOTHING = { isCollapsed: true, containsNode: () => false };
const selected = (node) => ({ isCollapsed: false, containsNode: (n) => n === node });

test("a field that is typed in keeps the browser's menu", () => {
  for (const type of ["text", "number", "search", "url", "email", "password"]) {
    assert.equal(keepsNativeMenu(input(type), NOTHING), true, type);
  }
  assert.equal(keepsNativeMenu(at({ tagName: "TEXTAREA", disabled: false }), NOTHING), true);
  assert.equal(keepsNativeMenu(at({ tagName: "DIV", isContentEditable: true }), NOTHING), true);
});

test("a control that is not, has none", () => {
  for (const type of ["range", "checkbox", "button", "color", "file"]) {
    assert.equal(keepsNativeMenu(input(type), NOTHING), false, type);
  }
  assert.equal(keepsNativeMenu(input("text", { disabled: true }), NOTHING), false);
  assert.equal(keepsNativeMenu(at(null), NOTHING), false, "a canvas, a button, a panel");
  assert.equal(keepsNativeMenu({}, null), false, "the document itself");
});

test("selected text keeps it, where the click is on that text", () => {
  const words = at(null), elsewhere = at(null);
  assert.equal(keepsNativeMenu(words, selected(words)), true);
  assert.equal(keepsNativeMenu(elsewhere, selected(words)), false);
});

test("the page's listener closes it, and leaves a click a view has answered", () => {
  let heard = null;
  holdNativeMenu({ addEventListener: (type, fn) => { assert.equal(type, "contextmenu"); heard = fn; }, getSelection: () => NOTHING });
  const click = (target, defaultPrevented = false) => {
    let closed = 0;
    heard({ target, defaultPrevented, preventDefault: () => { closed++; } });
    return closed;
  };
  assert.equal(click(at(null)), 1);
  assert.equal(click(input("text")), 0);
  assert.equal(click(at(null), true), 0);
});
