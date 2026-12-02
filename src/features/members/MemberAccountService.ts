import "server-only";
import { and, count, desc, eq, ne } from "drizzle-orm";
import { ilike, jsonText, upsert } from "@engine";
import { user } from "@schema/auth";
import { organization } from "@schema/club";
import { memberProfile } from "@schema/member-profile";
import { form, formSubmission, formVersion } from "@schema/forms";
import { AuditRepository } from "../../core/audit/AuditRepository";
import { FeatureAvailability } from "../../core/features/FeatureAvailability";
import {
  DomainError,
  requireVerifiedActor,
  type TrustedActor,
} from "../../core/authorization/AuthorizationService";
import type { Database } from "../../infrastructure/database/client";
import { MembershipRepository } from "./MembershipRepository";
import { formDefinitionSchema } from "../forms/form_schemas";
import {
  collectionPage,
  collectionQuerySchema,
  searchPattern,
} from "@/core/collections";
import {
  profileSchema,
  saveProfileSchema,
  type AccountWorkspace,
} from "./profile_schemas";

/** Whether someone may open administration: club staff or an event team. */
export type StaffCheck = (actor: TrustedActor) => Promise<boolean>;

/**
 * A member's own portal records. Every read and write is refused while the club
 * has the portal off, except that staff keep their own details for the admin
 * account menu.
 */
export class MemberAccountService {
  private readonly memberships: MembershipRepository;
  constructor(
    private readonly db: Database,
    private readonly features = new FeatureAvailability(db),
    private readonly staff: StaffCheck = async () => false,
  ) {
    this.memberships = new MembershipRepository(db);
  }

  private async scope(actor: TrustedActor, ownDetails = false) {
    requireVerifiedActor(actor);
    const organizationId = await this.memberships.installedOrganization();
    if (!organizationId)
      throw new DomainError(
        "SETUP_REQUIRED",
        "The club is not ready yet.",
        409,
      );
    const staffDetails =
      ownDetails &&
      !(await this.features.enabled(organizationId, "member_portal")) &&
      (await this.staff(actor));
    if (!staffDetails)
      await this.features.require(organizationId, "member_portal");
    return organizationId;
  }

  /** The signed-in person's own name for account menus; available with the portal off. */
  async displayName(actor: TrustedActor): Promise<string | null> {
    requireVerifiedActor(actor);
    const organizationId = await this.memberships.installedOrganization();
    const [saved] = organizationId
      ? await this.db
          .select({ profile: memberProfile.profile })
          .from(memberProfile)
          .where(
            and(
              eq(memberProfile.organizationId, organizationId),
              eq(memberProfile.userId, actor.userId),
            ),
          )
      : [];
    const name = saved
      ? profileSchema.parse(saved.profile).displayName.trim()
      : "";
    if (name) return name;
    const [identity] = await this.db
      .select({ name: user.name })
      .from(user)
      .where(eq(user.id, actor.userId));
    return identity?.name.trim() || null;
  }

  /** Event booking forms are listed with bookings, not with the forms a member sent. */
  private sentForms(organizationId: string) {
    return and(
      eq(form.id, formSubmission.formId),
      eq(form.organizationId, organizationId),
      ne(form.kind, "registration"),
    );
  }

  async workspace(actor: TrustedActor): Promise<AccountWorkspace> {
    const organizationId = await this.scope(actor, true);
    const [saved] = await this.db
      .select()
      .from(memberProfile)
      .where(
        and(
          eq(memberProfile.organizationId, organizationId),
          eq(memberProfile.userId, actor.userId),
        ),
      );
    const [identity] = await this.db
      .select({ name: user.name })
      .from(user)
      .where(eq(user.id, actor.userId));
    const rows = await this.db
      .select({
        id: formSubmission.id,
        status: formSubmission.status,
        createdAt: formSubmission.createdAt,
        definition: formVersion.definition,
      })
      .from(formSubmission)
      .innerJoin(
        formVersion,
        and(
          eq(formVersion.id, formSubmission.versionId),
          eq(formVersion.organizationId, organizationId),
          eq(formVersion.formId, formSubmission.formId),
        ),
      )
      .innerJoin(form, this.sentForms(organizationId))
      .where(
        and(
          eq(formSubmission.organizationId, organizationId),
          eq(formSubmission.submittedByUserId, actor.userId),
        ),
      )
      .orderBy(desc(formSubmission.createdAt))
      .limit(50);
    return {
      email: actor.email,
      authMethod: actor.authMethod,
      version: saved?.version ?? 0,
      profile: saved
        ? profileSchema.parse(saved.profile)
        : {
            displayName: identity?.name ?? "",
            phone: "",
            bio: "",
            interests: "",
            locale: "en",
          },
      responses: rows.map((row) => ({
        id: row.id,
        title: formDefinitionSchema.parse(row.definition).title,
        status: row.status,
        receivedAt: row.createdAt.toISOString(),
      })),
    };
  }

  async save(actor: TrustedActor, input: unknown) {
    const values = saveProfileSchema.parse(input);
    const organizationId = await this.scope(actor, true);
    await this.db.transaction(async (tx) => {
      await tx
        .select({ id: organization.id })
        .from(organization)
        .where(eq(organization.id, organizationId))
        .for("update");
      const [current] = await tx
        .select()
        .from(memberProfile)
        .where(
          and(
            eq(memberProfile.organizationId, organizationId),
            eq(memberProfile.userId, actor.userId),
          ),
        );
      if ((current?.version ?? 0) !== values.expectedVersion)
        throw new DomainError(
          "PROFILE_CHANGED",
          "Your profile changed in another tab. Reload it before saving.",
          409,
        );
      await upsert(
        tx,
        memberProfile,
        { organizationId, userId: actor.userId, profile: values.profile },
        {
          target: [memberProfile.organizationId, memberProfile.userId],
          set: {
            profile: values.profile,
            version: (current?.version ?? 0) + 1,
            updatedAt: new Date(),
          },
        },
      );
      await new AuditRepository().record(tx, {
        organizationId,
        actorUserId: actor.userId,
        action: "member.profile_updated",
      });
    });
    return this.workspace(actor);
  }

  async responses(actor: TrustedActor, raw: unknown = {}) {
    const organizationId = await this.scope(actor);
    const input = collectionQuerySchema.parse(raw);
    return this.db.transaction(
      async (tx) => {
        const where = and(
          eq(formSubmission.organizationId, organizationId),
          eq(formSubmission.submittedByUserId, actor.userId),
          input.search
            ? ilike(
                jsonText(formVersion.definition, "title"),
                searchPattern(input.search),
              )
            : undefined,
        );
        const join = and(
          eq(formVersion.id, formSubmission.versionId),
          eq(formVersion.organizationId, organizationId),
          eq(formVersion.formId, formSubmission.formId),
        );
        const [matched] = await tx
          .select({ total: count() })
          .from(formSubmission)
          .innerJoin(formVersion, join)
          .innerJoin(form, this.sentForms(organizationId))
          .where(where);
        const page = collectionPage(matched.total, input.page, input.pageSize);
        const rows = await tx
          .select({
            id: formSubmission.id,
            status: formSubmission.status,
            createdAt: formSubmission.createdAt,
            title: jsonText<string>(formVersion.definition, "title"),
          })
          .from(formSubmission)
          .innerJoin(formVersion, join)
          .innerJoin(form, this.sentForms(organizationId))
          .where(where)
          .orderBy(desc(formSubmission.createdAt), formSubmission.id)
          .limit(input.pageSize)
          .offset((page - 1) * input.pageSize);
        return {
          items: rows.map(({ createdAt, ...row }) => ({
            ...row,
            receivedAt: createdAt.toISOString(),
          })),
          total: matched.total,
          page,
          pageSize: input.pageSize,
        };
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
  }
}
