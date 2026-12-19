/** A profile lookup asserts a current account, unlike a file or an explicit mirror. */
export async function checkProfileOwner(
  requested: string,
  contributor: { readonly login: string; readonly userId: number },
  fetchAccount: (url: string) => Promise<Response>,
): Promise<void> {
  let ownerId: unknown;
  try {
    const response = await fetchAccount(`https://api.github.com/users/${encodeURIComponent(requested)}`);
    if (response.ok) {
      const account = await response.json() as { id?: unknown };
      ownerId = account.id;
    }
  } catch {
    // No network result is not evidence of a different account.
  }
  if (typeof ownerId !== 'number' || !Number.isSafeInteger(ownerId) || ownerId < 1) {
    throw new Error(`Cannot confirm GitHub account @${requested}. Retry later or verify the downloaded snapshot locally.`);
  }
  if (ownerId !== contributor.userId) {
    throw new Error(
      `Profile identity mismatch: @${requested} (#${ownerId}) requested, snapshot names @${contributor.login} (#${contributor.userId}).`,
    );
  }
}
