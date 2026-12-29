import { expect, test, type Page } from "@playwright/test";
import { loginAs, open } from "./lib/auth.mjs";
import { NAMES, ORG_A } from "./lib/env.mjs";

async function noSidewaysScroll(page: Page) {
  const over = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(over).toBeLessThanOrEqual(1);
}

/** The ids in /players/<left>/vs/<right>. */
function pair(url: string) {
  const m = url.match(/\/players\/([^/?]+)\/vs\/([^/?]+)/);
  expect(m, `not a compare url: ${url}`).not.toBeNull();
  return { left: m![1], right: m![2] };
}

/** Taps the first player in the open picker who is not already on that side. */
async function pickFirst(page: Page) {
  const dialog = page.getByRole("dialog", { name: "Compare with" });
  await expect(dialog).toBeVisible();
  await dialog.locator('button[aria-current="false"]').first().click();
  await expect(dialog).toHaveCount(0);
}

test("VS beside the name opens Compare; either side can be changed", async ({ page }, info) => {
  const shots = `e2e/out/shots/${info.project.name}/compare`;
  await loginAs(page, "organiser", ORG_A);
  await open(page, "/profile");
  await expect(page.getByRole("heading", { name: NAMES.organiser })).toBeVisible();

  // VS is a real button on the name row, not a dim word among the icons.
  const vs = page.getByRole("button", { name: "Compare with another player" });
  await expect(vs).toBeVisible();
  const box = await vs.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  await expect(page.getByRole("link", { name: /^Hero/ })).toBeVisible();
  await noSidewaysScroll(page);
  await page.screenshot({ path: `${shots}-profile.png` });

  await vs.click();
  await pickFirst(page);
  await expect(page).toHaveURL(/\/vs\//);
  await expect(page.getByText("Side by side")).toBeVisible();
  const first = pair(page.url());

  // Outs read as a number with a word, never as dots.
  const h2h = page.getByText("Head to head");
  if (await h2h.count()) {
    await expect(page.getByText(/^outs?$/).first()).toBeVisible();
  }
  await noSidewaysScroll(page);
  await page.screenshot({ path: `${shots}-pair.png`, fullPage: true });

  // The left player is no longer fixed: change it, the right one stays.
  await page.getByRole("button", { name: /^Change / }).first().click();
  await pickFirst(page);
  await expect.poll(() => pair(page.url()).left).not.toBe(first.left);
  const second = pair(page.url());
  expect(second.right).toBe(first.right);
  expect(second.left).not.toBe(second.right);
  await expect(page.getByText("Side by side")).toBeVisible();
  await noSidewaysScroll(page);
  await page.screenshot({ path: `${shots}-left-changed.png`, fullPage: true });

  // And the right side still changes on its own.
  await page.getByRole("button", { name: /^Change / }).nth(1).click();
  await pickFirst(page);
  await expect.poll(() => pair(page.url()).right).not.toBe(second.right);
  expect(pair(page.url()).left).toBe(second.left);
});
