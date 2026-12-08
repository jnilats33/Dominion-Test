package app.dominion.mobile.test;

/** Historical wire identifiers; not display labels. */
final class DominionRoleIdentity {
    private static final String ROLE_ONE = "Master";
    private static final String ROLE_TWO = "Daisy";

    private DominionRoleIdentity() {}

    static boolean isLegacyRole(String role) {
        return ROLE_ONE.equals(role) || ROLE_TWO.equals(role);
    }
}
