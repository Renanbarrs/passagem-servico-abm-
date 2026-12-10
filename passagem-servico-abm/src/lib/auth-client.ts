"use client";

import { createAuthClient } from "better-auth/react";
import { adminClient } from "better-auth/client/plugins";
import {
  portalAccessControl,
  portalAuthRoles,
} from "@/lib/auth/permissions";

export const authClient = createAuthClient({
  plugins: [
    adminClient({
      ac: portalAccessControl,
      roles: portalAuthRoles,
    }),
  ],
});
