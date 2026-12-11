/** @type {import('next').NextConfig} */
const nextConfig = {
  // the SQLite database is read on the server only (node:sqlite, built into Node 22.13+)
  serverExternalPackages: [],
};
export default nextConfig;
