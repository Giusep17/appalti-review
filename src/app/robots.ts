import type { MetadataRoute } from "next";

/** Pre-publication posture: the workbench is not meant to be indexed by search engines. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", disallow: "/" }],
  };
}
