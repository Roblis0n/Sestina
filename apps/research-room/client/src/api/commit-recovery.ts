/** A failed reply is not evidence that a mutation failed. Resolve its existing
 * operation identity before allowing another submission. Never retry the write. */
export async function commitWithReceipt<T>(
  commit: () => Promise<T>,
  lookup: () => Promise<T | null>,
): Promise<T> {
  try {
    return await commit();
  } catch (original) {
    let saved: T | null;
    try {
      saved = await lookup();
    } catch {
      throw Object.assign(new Error("commit_result_unknown"), {
        code: "commit_result_unknown",
      });
    }
    if (saved !== null) return saved;
    throw original;
  }
}
