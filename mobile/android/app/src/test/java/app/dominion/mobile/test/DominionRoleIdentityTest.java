package app.dominion.mobile.test;

import org.junit.Test;
import static org.junit.Assert.*;

public class DominionRoleIdentityTest {
    @Test
    public void acceptsExistingWireRoles() {
        assertTrue(DominionRoleIdentity.isLegacyRole("Master"));
        assertTrue(DominionRoleIdentity.isLegacyRole("Daisy"));
    }

    @Test
    public void rejectsUnknownAndUnmigratedRoles() {
        String[] invalid = {null, "", "role1", "role2", "unknown",
            "master", "daisy", " Master", "Daisy ", "__proto__"};
        for (String role : invalid) {
            assertFalse(String.valueOf(role), DominionRoleIdentity.isLegacyRole(role));
        }
    }
}
