"use client";

import type { CollectionPage } from "@/core/collections";
import type { AccountWorkspace } from "@/features/members/profile_schemas";
import { useResource } from "./api";
import { shortDate } from "./member-bookings";
import { useCollectionLocation } from "./collection-location";
import { CollectionPagination } from "./collection-pagination";
import { Icon } from "./icon";
import { Loading, Notice } from "./primitives";

type SentForm = AccountWorkspace["responses"][number];

const formStatus: Record<SentForm["status"], { label: string; tone: string }> =
  {
    new: { label: "Received", tone: "info" },
    reviewing: { label: "Being reviewed", tone: "warning" },
    closed: { label: "Done", tone: "success" },
  };

/** Forms this account sent while signed in: titles, dates and status, never the answers. */
export function MemberForms() {
  const { params, change } = useCollectionLocation();
  const page = Number(params.get("responsesPage")) || 1;
  const search = params.get("responsesSearch") ?? "";
  const { data, error, refresh } = useResource<
    CollectionPage & { items: SentForm[] }
  >(
    `/api/account/responses?${new URLSearchParams({ page: String(page), search })}`,
  );
  return (
    <section
      className="member-card member-forms"
      aria-labelledby="member-forms-title"
    >
      <header className="member-card-heading">
        <h2 id="member-forms-title">Forms you sent</h2>
      </header>
      {data && (data.total > data.pageSize || search) && (
        <label className="member-search">
          <span>Find a form</span>
          <span className="member-search-input">
            <Icon name="search" width={16} height={16} aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={(event) =>
                change(
                  { responsesSearch: event.target.value, responsesPage: 1 },
                  false,
                )
              }
            />
          </span>
        </label>
      )}
      {error && (
        <Notice>
          Your forms could not be loaded. {error}{" "}
          <button className="inline-button" onClick={refresh}>
            Try again
          </button>
        </Notice>
      )}
      {!data && !error && <Loading />}
      {data && data.items.length > 0 && (
        <ul className="member-rows" data-private>
          {data.items.map((item) => (
            <li key={item.id} className="member-row">
              <span className="member-row-icon" aria-hidden="true">
                <Icon name="forms" />
              </span>
              <div className="member-row-copy">
                <strong>{item.title}</strong>
                <span>
                  Sent <time dateTime={item.receivedAt}>
                    {shortDate(item.receivedAt)}
                  </time>
                </span>
              </div>
              <span className="member-row-status">
                <span
                  className={`member-chip member-chip-${formStatus[item.status].tone}`}
                >
                  {formStatus[item.status].label}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {data && data.items.length === 0 && (
        <div className="member-empty">
          <Icon name="forms" />
          <h3>{search ? "No forms match" : "No forms sent yet"}</h3>
          <p>
            {search
              ? "Try another word."
              : "Forms you send while signed in show up here."}
          </p>
        </div>
      )}
      {data && data.total > data.pageSize && (
        <CollectionPagination
          {...data}
          noun="forms"
          onPage={(next) => change({ responsesPage: next }, false)}
        />
      )}
    </section>
  );
}
