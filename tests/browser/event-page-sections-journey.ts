import { expect, type Page } from "@playwright/test";

/** B01 edits actual section data, then restores presentation without losing it. */
export async function eventPageSectionsJourney(editor: Page) {
  await editor
    .getByRole("button", { name: "Add section", exact: true })
    .click();
  await editor
    .getByRole("button", { name: "Add Programme", exact: true })
    .click();
  await editor
    .getByRole("textbox", { name: "Heading", exact: true })
    .fill("Afternoon programme");
  const programme = editor.getByRole("region", {
    name: "Programme items",
    exact: true,
  });
  await programme.getByRole("button", { name: /^Add / }).click();
  await programme
    .getByRole("textbox", { name: "Time or day", exact: true })
    .fill("16:00");
  await programme
    .getByRole("textbox", { name: "Activity", exact: true })
    .fill("Welcome and introductions");
  await programme
    .getByRole("textbox", { name: "Details", exact: true })
    .fill("Meet the synthetic event team.");
  await editor
    .getByRole("button", { name: "Add section", exact: true })
    .click();
  await editor.getByRole("button", { name: "Add FAQ", exact: true }).click();
  const questions = editor.getByRole("region", {
    name: "Questions",
    exact: true,
  });
  await questions.getByRole("button", { name: /^Add / }).click();
  await questions
    .getByRole("textbox", { name: "Question", exact: true })
    .fill("What should I bring?");
  await questions
    .getByRole("textbox", { name: "Answer", exact: true })
    .fill("Bring comfortable shoes.");

  // The active Content tab returns from a section to the list of sections.
  await editor.getByRole("button", { name: "Content", exact: true }).click();
  const sections = editor.getByRole("navigation", {
    name: "Event page editor",
    exact: true,
  });
  const faqBeforeProgramme = async () => {
    const order = await sections
      .getByRole("button", { name: /^Edit / })
      .evaluateAll((rows) => rows.map((row) => row.getAttribute("aria-label")));
    return (
      order.indexOf("Edit Questions (FAQ)") <
      order.indexOf("Edit Afternoon programme")
    );
  };
  // Rows are named by their visible title, with the type when it differs.
  await expect(
    sections.getByRole("button", { name: "Edit Questions (FAQ)", exact: true }),
  ).toBeVisible();
  expect(await faqBeforeProgramme()).toBe(false);
  // Drag FAQ onto Programme: it lands above it.
  const grip = sections.getByRole("button", {
    name: "Reorder Questions (FAQ)",
    exact: true,
  });
  await grip.scrollIntoViewIfNeeded();
  const from = await grip.boundingBox();
  if (!from) throw new Error("The drag handle is not visible.");
  await editor.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await editor.mouse.down();
  await editor.mouse.move(
    from.x + from.width / 2 + 12,
    from.y + from.height / 2 - 12,
    { steps: 5 },
  );
  const to = await sections
    .getByRole("button", { name: "Edit Afternoon programme", exact: true })
    .boundingBox();
  if (!to) throw new Error("The drop target is not visible.");
  await editor.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {
    steps: 10,
  });
  await editor.mouse.up();
  await expect.poll(faqBeforeProgramme).toBe(true);
  // The arrow keys move it too, and the handle keeps the focus.
  await grip.focus();
  await editor.keyboard.press("ArrowDown");
  await expect.poll(faqBeforeProgramme).toBe(false);
  await expect(grip).toBeFocused();
  // The list shows no positions, so the move is announced.
  await expect(sections.getByRole("status")).toHaveText(
    /^Questions \(FAQ\) moved to \d+ of \d+\.$/,
  );
  // So does the row's menu, which is what a phone uses.
  await sections
    .getByLabel("Actions for Questions (FAQ)", { exact: true })
    .click();
  await sections
    .getByRole("group", {
      name: "Actions for Questions (FAQ) options",
      exact: true,
    })
    .getByRole("button", { name: "Move up", exact: true })
    .click();
  await expect.poll(faqBeforeProgramme).toBe(true);
  await editor
    .getByRole("checkbox", { name: "Show Afternoon programme", exact: true })
    .uncheck();
  await editor
    .getByRole("button", { name: "Preview changes", exact: true })
    .click();
  const preview = editor.getByRole("dialog", {
    name: "Preview changes",
    exact: true,
  });
  const frame = preview.frameLocator('iframe[title="Unsaved website preview"]');
  await expect(
    frame
      .locator(".cms-faq")
      .getByText("What should I bring?", { exact: true }),
  ).toBeVisible();
  await expect(
    frame.getByRole("heading", { name: "Afternoon programme", exact: true }),
  ).toHaveCount(0);
  await preview
    .getByRole("button", { name: "Back to editor", exact: true })
    .click();
  await editor
    .getByRole("checkbox", { name: "Show Afternoon programme", exact: true })
    .check();
  await editor.getByRole("button", { name: "Content", exact: true }).click();
  await editor
    .getByRole("navigation", { name: "Event page editor", exact: true })
    .getByRole("button", { name: "Edit Afternoon programme", exact: true })
    .click();
  await expect(
    programme.getByRole("textbox", { name: "Activity", exact: true }),
  ).toHaveValue("Welcome and introductions");
  await editor
    .getByRole("button", { name: "Theme & appearance", exact: true })
    .click();
  await editor
    .getByRole("combobox", { name: "Colour palette", exact: true })
    .selectOption("warm");
  await editor.getByLabel("Accent colour", { exact: true }).fill("#7f1d1d");
  await editor
    .getByRole("combobox", { name: "Font style", exact: true })
    .selectOption("classic");
  await editor
    .getByRole("combobox", { name: "Content width", exact: true })
    .selectOption("focused");
}

export async function publicClubStyle(page: Page) {
  return page.locator(".public-site").evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      accent: style.getPropertyValue("--club-accent"),
      font: style.fontFamily,
      background: style.backgroundColor,
      color: style.color,
    };
  });
}
