export interface ProfileOwnerCheckOptions {
  /**
   * When true, a GitHub REST API rate-limit response (HTTP 403/429) degrades
   * to a warning if and only if `requested` matches `contributor.login`
   * case-insensitively. Mismatched IDs, 404s, and renamed logins still throw.
   */
  readonly allowRateLimitedLoginMatch?: boolean;
}

export type ProfileOwnerCheckResult =
  | { readonly status: 'confirmed'; readonly ownerId: number }
  | {
      readonly status: 'rate_limited_login_match';
      readonly warning: 'ACCOUNT_ID_UNCONFIRMED_RATE_LIMIT';
    };

/** A profile lookup asserts a current account, unlike a file or an explicit mirror. */
export async function checkProfileOwnerStatus(
  requested: string,
  contributor: { readonly login: string; readonly userId: number },
  fetchAccount: (url: string) => Promise<Response>,
  options: ProfileOwnerCheckOptions = {},
): Promise<ProfileOwnerCheckResult> {
  let ownerId: unknown;
  let rateLimited = false;
  try {
    const response = await fetchAccount(`https://api.github.com/users/${encodeURIComponent(requested)}`);
    if (response.ok) {
      const account = await response.json() as { id?: unknown };
      ownerId = account.id;
    } else if (response.status === 403 || response.status === 429) {
      rateLimited = true;
    }
  } catch {
    // No network result is not evidence of a different account.
  }
  if (typeof ownerId === 'number' && Number.isSafeInteger(ownerId) && ownerId >= 1) {
    if (ownerId !== contributor.userId) {
      throw new Error(
        `Profile identity mismatch: @${requested} (#${ownerId}) requested, snapshot names @${contributor.login} (#${contributor.userId}).`,
      );
    }
    return { status: 'confirmed', ownerId };
  }
  if (
    rateLimited &&
    options.allowRateLimitedLoginMatch === true &&
    requested.toLowerCase() === contributor.login.toLowerCase()
  ) {
    return {
      status: 'rate_limited_login_match',
      warning: 'ACCOUNT_ID_UNCONFIRMED_RATE_LIMIT',
    };
  }
  throw new Error(`Cannot confirm GitHub account @${requested}. Retry later or verify the downloaded snapshot locally.`);
}

/** Strict variant that always requires a live numeric GitHub account ID match. */
export async function checkProfileOwner(
  requested: string,
  contributor: { readonly login: string; readonly userId: number },
  fetchAccount: (url: string) => Promise<Response>,
): Promise<void> {
  await checkProfileOwnerStatus(requested, contributor, fetchAccount, {
    allowRateLimitedLoginMatch: false,
  });
}
