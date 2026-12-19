import "server-only";
import { createSpursNext } from "@spurs/auth/next";

export const spurs = createSpursNext({
  scope: "openid profile email phone",
});
