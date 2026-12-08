import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { InvitationBanner } from "./invitation-banner";

const invitation = {
  organization_name: "Acme",
  role: "member",
  email: null,
};

it("names the project and grant before a new member registers", () => {
  render(
    <InvitationBanner
      invitation={{
        ...invitation,
        project_id: "project-1",
        project_name: "Mars",
        grant: "use",
      }}
      action="signUp"
    />,
  );
  expect(screen.getByText("Project: Mars · Can use")).toBeVisible();
  expect(screen.getByText(/Create an account to review the project/)).toBeVisible();
});

it("keeps organization-only invitations on their existing sign-in copy", () => {
  render(<InvitationBanner invitation={invitation} action="signIn" />);
  expect(screen.getByText(/Sign in and you will be in the workspace right away/)).toBeVisible();
  expect(screen.queryByText(/Project:/)).not.toBeInTheDocument();
});
