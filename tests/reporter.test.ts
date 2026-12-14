import { describe, expect, it, vi } from "vitest";
import { postPlaceholderComment } from "../src/github/reporter";
import type { Octokit } from "../src/github/context";

function fakeOctokit(existingComments: Array<{ id: number; body?: string }>) {
  const createComment = vi.fn();
  const octokit = {
    paginate: vi.fn().mockResolvedValue(existingComments),
    rest: {
      issues: {
        listComments: vi.fn(),
        createComment,
        updateComment: vi.fn(),
      },
    },
  };
  return { octokit: octokit as unknown as Octokit, createComment };
}

describe("postPlaceholderComment", () => {
  it("creates a marked placeholder comment when none exists", async () => {
    const { octokit, createComment } = fakeOctokit([]);
    await postPlaceholderComment(octokit, "acme", "widgets", 7);

    expect(createComment).toHaveBeenCalledTimes(1);
    const body = createComment.mock.calls[0]?.[0].body as string;
    expect(body).toContain("triaging");
    expect(body).toContain("<!-- sieve-triage -->");
  });

  it("does not overwrite an existing marked comment (e.g. a final decision already posted)", async () => {
    const { octokit, createComment } = fakeOctokit([{ id: 1, body: "Already decided\n\n<!-- sieve-triage -->" }]);
    await postPlaceholderComment(octokit, "acme", "widgets", 7);

    expect(createComment).not.toHaveBeenCalled();
  });
});
