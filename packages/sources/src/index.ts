// @himyc/sources — ChangeSource implementations (Epic 04).
export { EMPTY_TREE, GitRunner, redact } from "./git";
export {
  type CommitApiInfo,
  type FetchLike,
  GitHubApi,
  type IssueInfo,
  issueRefs,
  type PullInfo,
} from "./github/api";
export {
  type GitHubToken,
  type GitHubTokenProvider,
  ghAuthToken,
  gitAuthHeader,
  TokenChain,
} from "./github/auth";
export {
  type DeviceCode,
  type DeviceToken,
  pollDeviceFlow,
  startDeviceFlow,
} from "./github/device-flow";
export { GitHubSource, type GitHubSourceOptions } from "./github/source";
export { assertSafeRevs, INPUT_EXAMPLES, isSafeRev, parseInput } from "./input";
export { LocalGitSource, MERGE_WARNING } from "./local";
export { GitRepo } from "./repo";
export type * from "./types";
