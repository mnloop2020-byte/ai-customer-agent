// the sitting configuration for the Next.js application, allowing you to customize various aspects of the build and development process. This file can include settings for things like webpack configuration, environment variables, API routes, and more. By defining a custom next.config.ts file, you can tailor the behavior of your Next.js application to better suit your specific requirements and optimize performance, security, and developer experience. 


import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

// Translations: the request config decides the language per request (no locale in the URL).
const withNextIntl = createNextIntlPlugin("./src/shared/i18n/request.ts");

const nextConfig: NextConfig = {
  // Dev logs would otherwise print Server Function arguments (message text, push endpoints and keys).
  logging: { serverFunctions: false },
};

export default withNextIntl(nextConfig);
