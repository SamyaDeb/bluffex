type Env = Record<string, string | undefined>;
export const REQUIRED_URLS: string[];
export const OPTIONAL_URLS: string[];
export const REQUIRED: string[];
export function isHostedBuild(env: Env): boolean;
export function hostingProblems(env: Env): string[];
