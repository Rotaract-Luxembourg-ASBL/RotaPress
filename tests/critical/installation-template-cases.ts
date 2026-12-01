import { expect, it } from "vitest";
import type { Database } from "../../src/infrastructure/database/client";
import { auditEntry, installation, organization } from "@schema/club";
import { form } from "@schema/forms";
import type {
  AuthorizationService,
  TrustedActor,
} from "../../src/core/authorization/AuthorizationService";
import { InstallationService } from "../../src/core/installation/InstallationService";
import { DatabaseInstallationStore } from "../../src/core/installation/DatabaseInstallationStore";
import { CmsService } from "../../src/features/cms/CmsService";
import { WebsiteSetupService } from "../../src/features/cms/WebsiteSetupService";
import { CmsKitService } from "../../src/features/cms/kits/CmsKitService";
import { kits, type KitId } from "../../src/features/cms/kits/catalogue";
import { websiteThemes } from "../../src/features/cms/appearance";
import { FormService } from "../../src/features/forms/FormService";
import { MediaService } from "../../src/features/media/MediaService";
import { LocalStorageDriver } from "../../src/infrastructure/storage/LocalStorageDriver";
import { resolve } from "node:path";

export function installationTemplateChecks(
  get: () => {
    db: Database;
    authorization: AuthorizationService;
    actor: (label: string) => Promise<TrustedActor>;
    prepareClaim: (actor: TrustedActor) => Promise<object>;
  },
) {
  function services() {
    const { db, authorization } = get();
    const media = new MediaService(
      db,
      authorization,
      new LocalStorageDriver(resolve(".local/test-uploads")),
    );
    const forms = new FormService(db, authorization);
    const cms = new CmsService(db, authorization, media, forms);
    const kitService = new CmsKitService(
      db,
      authorization,
      media,
      cms,
      forms,
      true,
    );
    const website = new WebsiteSetupService(
      db,
      authorization,
      media,
      cms,
      kitService,
    );
    return { db, cms, forms, website };
  }

  it.each(Object.keys(kits) as KitId[])(
    "C01 publishes the chosen %s template atomically with owner setup",
    async (templateId) => {
      const { actor, prepareClaim } = get();
      const { db, cms, forms, website } = services();
      const owner = await actor("template-owner");
      const claim = await prepareClaim(owner);
      // An unexpected failure in either step keeps the claim and installation
      // for a safe retry. A refused publication is the next case.
      for (const failing of ["selectTemplate", "publishSelected"] as const) {
        const broken = new InstallationService(
          new DatabaseInstallationStore(db),
          {
            selectTemplate: (...input) => website.selectTemplate(...input),
            publishSelected: (...input) => website.publishSelected(...input),
            [failing]: async () => {
              throw new Error("Synthetic template failure");
            },
          },
        );
        await expect(
          broken.complete(owner, { ...claim, templateId }),
        ).rejects.toThrow("Synthetic template failure");
        expect(await db.select().from(organization)).toHaveLength(0);
        expect(
          (await db.select().from(installation))[0].completedAt,
        ).toBeNull();
        expect(await cms.publicHome("en")).toEqual({
          configured: false,
          page: null,
        });
      }
      const installer = new InstallationService(
        new DatabaseInstallationStore(db),
        website,
      );
      const result = await installer.complete(owner, {
        ...claim,
        templateId,
        profile: {
          clubType: "rotaract",
          districtNumber: "2160",
          city: "Example city",
          country: "Example country",
          polarisUrl: "https://portal.example.test/club",
        },
      });
      expect(result.profile).toMatchObject({
        districtNumber: "2160",
        city: "Example city",
      });
      expect(result.website).toBe("published");

      // Theme, homepage, inner pages, menu, header and footer are live together.
      const workspace = await website.workspace(owner, "en");
      expect(workspace.selection?.kitId).toBe(templateId);
      expect(workspace.site.published).toEqual(workspace.site.draft);
      expect(workspace.site.published?.themeId).toBe(templateId);
      expect(workspace.contents).toHaveLength(
        kits[templateId].websiteRecipes.length,
      );
      expect(
        workspace.contents.every(
          (item) => item.publishedRevisionId === item.draftRevisionId,
        ),
      ).toBe(true);
      const home = await cms.publicHome("en");
      expect(home.page?.id).toBe(workspace.site.draft.homePageId);
      expect(home.page?.data.root.props.kit).toBe(templateId);
      const site = await cms.publicSite("en");
      expect(site.themeId).toBe(templateId);
      expect(site.header?.root.props.kit).toBe(templateId);
      expect(site.footer?.root.props.kit).toBe(templateId);
      expect(site.navigation.map((item) => item.label)).toEqual([
        "Home",
        "About",
        "Projects",
        "Events",
        "Calendar",
        "Join",
        "Contact",
      ]);
      expect((await cms.publicPage("en", "about"))?.title).toBe("About");
      // The template's own Contact form is published with the page showing it.
      const contact = await forms.detail(
        owner,
        workspace.site.draft.contactFormId!,
      );
      expect(contact.publishedVersionId).toBeTruthy();
      expect(
        (await db.select({ action: auditEntry.action }).from(auditEntry)).map(
          (entry) => entry.action,
        ),
      ).toEqual(
        expect.arrayContaining([
          "cms.website.template_selected",
          "cms.website.published",
          "installation.completed",
        ]),
      );

      // C03: later edits stay private until the editor publishes them.
      const draft = await cms.detail(owner, home.page!.id, "en");
      const saved = await cms.save(owner, {
        id: draft.id,
        locale: "en",
        expectedRevisionId: draft.draft.id,
        title: "A private rewrite",
        slug: draft.draft.slug,
        description: draft.draft.description,
        socialImageId: draft.draft.socialImageId,
        data: draft.draft.data,
      });
      expect(saved.publishedRevisionId).not.toBe(saved.draft.id);
      expect((await cms.publicHome("en")).page?.title).toBe(home.page?.title);

      await expect(
        installer.complete(owner, { ...claim, templateId }),
      ).rejects.toMatchObject({ code: "SETUP_CLAIM_INVALID" });
      expect((await website.workspace(owner, "en")).contents).toHaveLength(
        workspace.contents.length,
      );
    },
  );

  it("C01 finishes setup with the template as a draft when publication is refused", async () => {
    const { actor, prepareClaim } = get();
    const { db, cms, forms, website } = services();
    const owner = await actor("refused-owner");
    const claim = await prepareClaim(owner);
    // A real refusal: the Contact page embeds a form that can no longer be
    // published, so the reviewed publication rejects the website.
    const installer = new InstallationService(
      new DatabaseInstallationStore(db),
      {
        selectTemplate: async (selecting, input, tx) => {
          await website.selectTemplate(selecting, input, tx);
          const [contact] = await tx.select().from(form);
          await forms.archive(
            selecting,
            contact.id,
            { expectedRevision: contact.draftRevision, archived: true },
            tx,
          );
        },
        publishSelected: (...input) => website.publishSelected(...input),
      },
    );
    const result = await installer.complete(owner, {
      ...claim,
      templateId: "rotaract-action",
    });
    expect(result.website).toBe("draft");
    expect(await db.select().from(organization)).toHaveLength(1);
    expect((await db.select().from(installation))[0].completedAt).toBeTruthy();

    // Nothing of the refused attempt is public; the whole template is kept.
    const workspace = await website.workspace(owner, "en");
    expect(workspace.selection?.kitId).toBe("rotaract-action");
    expect(workspace.site.published).toBeNull();
    expect(workspace.contents).toHaveLength(
      kits["rotaract-action"].websiteRecipes.length,
    );
    expect(
      workspace.contents.every((item) => item.publishedRevisionId === null),
    ).toBe(true);
    expect(await cms.publicHome("en")).toEqual({
      configured: false,
      page: null,
    });
    expect(await cms.publicPage("en", "about")).toBeNull();
    const actions = (
      await db.select({ action: auditEntry.action }).from(auditEntry)
    ).map((entry) => entry.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        "cms.website.template_selected",
        "cms.website.setup_publication_deferred",
        "installation.completed",
      ]),
    );
    expect(actions).not.toContain("cms.website.published");
    // Setup is finished: the consumed claim cannot run it again.
    await expect(
      installer.complete(owner, { ...claim, templateId: "rotaract-action" }),
    ).rejects.toMatchObject({ code: "SETUP_CLAIM_INVALID" });
  });

  it("C01 without a template creates no pages and keeps the plain welcome page", async () => {
    const { actor, prepareClaim } = get();
    const { db, cms, website } = services();
    const owner = await actor("plain-owner");
    await new InstallationService(
      new DatabaseInstallationStore(db),
      website,
    ).complete(owner, await prepareClaim(owner));
    const workspace = await website.workspace(owner, "en");
    expect(workspace.contents).toHaveLength(0);
    expect(workspace.site.published).toBeNull();
    // `configured: false` selects the built-in welcome page, not a missing page.
    expect(await cms.publicHome("en")).toEqual({
      configured: false,
      page: null,
    });
    // A website nobody has styled is plain. The earlier look keeps its own ID,
    // so installations that saved it are unchanged.
    const site = await cms.publicSite("en");
    expect(site.themeId).toBe("simple");
    expect(websiteThemes.default).toMatchObject({
      name: "Community",
      paper: "#f8f6f0",
      accent: "#25636b",
      width: "1240px",
      blockGap: "40px",
    });
    expect(site.header).toBeNull();
    expect(site.footer).toBeNull();
  });
}
