const staticExport = process.env.WANDERLY_STATIC_EXPORT === 'true';
const basePath = staticExport ? (process.env.NEXT_PUBLIC_BASE_PATH || '') : '';

/** @type {import('next').NextConfig} */
const nextConfig = {
  agentRules: false,
  output: staticExport ? 'export' : undefined,
  basePath: basePath || undefined,
  images: staticExport ? { unoptimized: true } : undefined,
  // Static hosting has no server, so the export skips `.ts` API route handlers;
  // every page and layout is `.tsx`. Server builds and `next dev` keep the routes.
  pageExtensions: staticExport ? ['tsx', 'jsx'] : undefined,
};

export default nextConfig;
