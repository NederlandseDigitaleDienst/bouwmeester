"""What the assistant's functions are called, for the person who confirms them.

A card for a change has to say what will happen in words that do not come from
the language model: it reads parliamentary papers and Mattermost messages, so
its own summary is no ground to agree on.  The words here follow from the route.
"""

# The thing a route changes, by the last fixed part of its path.
ONDERWERPEN: dict[str, str] = {
    "abonnementen": "Zoekterm",
    "activities": "Activiteit",
    "attachments": "Bijlage",
    "bijlage": "Bijlage",
    "bron-detail": "Brongegevens",
    "casussen": "Casus",
    "casussoorten": "Casussoort",
    "cirkel": "Cirkel",
    "columns": "Kolom",
    "comments": "Opmerking",
    "contacts": "Contactpersoon",
    "credentials": "Passkey",
    "debatten": "Debataankondiging",
    "edge-schema-rules": "Regel voor verbindingen",
    "edge-types": "Type verbinding",
    "edges": "Verbinding",
    "eenheden": "Eenheid",
    "eenheid-modules": "Module van eenheid",
    "emails": "E-mailadres",
    "focus": "Focus",
    "foto": "Eigen foto",
    "fotos": "Foto",
    "github-links": "GitHub-link",
    "initiatieven": "Initiatief",
    "interesse": "Interesse in rol",
    "issues": "Onderzoeksvraag",
    "keuze": "Naamkeuze op de orgplaat",
    "koppelingen": "Koppeling",
    "kringen": "Smoelenboek",
    "leads": "Lead",
    "leden": "Lid",
    "lidmaatschappen": "Mattermost-lidmaatschap",
    "link": "Eigen Mattermost-koppeling",
    "mattermost-channels": "Kanaalkoppeling",
    "members": "Lid",
    "nodes": "Onderwerp",
    "opdrachten": "Opdracht",
    "org-placements": "Teamverzoek",
    "organisatie": "Organisatie-eenheid",
    "organisaties": "Plaatsing",
    "orgplaten": "Orgplaat",
    "people": "Persoon",
    "phones": "Telefoonnummer",
    "raakvlakken": "Raakvlak",
    "resource-permissions": "Toegang",
    "rollen": "Rol",
    "samenwerkingsverbanden": "Samenwerkingsverband",
    "settings": "Instellingen van initiatief",
    "sharing": "Gedeelde toegang",
    "signaalcontext": "Uitleg voor de beoordeling",
    "soorten": "Soorten van casus",
    "stakeholder-assessments": "Inschatting van belanghebbende",
    "stakeholders": "Betrokkene",
    "tags": "Tag",
    "tasks": "Taak",
    "team": "Teamlid",
    "updates": "Update",
    "verslag": "Onderzoeksverslag",
    "vragen": "Vraag",
    "whitelist": "Adres op de toegangslijst",
}

_WERKWOORDEN = {
    "GET": "ophalen",
    "POST": "toevoegen",
    "PUT": "wijzigen",
    "PATCH": "wijzigen",
    "DELETE": "verwijderen",
}

# Where thing plus verb does not say what happens. By function name.
HANDELINGEN: dict[str, str] = {
    "approve_edge": "Voorgestelde verbinding goedkeuren",
    "approve_placement": "Teamverzoek goedkeuren",
    "assign_role": "Rol toekennen",
    "casus_kanaalbericht_opnieuw": "Kanaalbericht opnieuw versturen",
    "complete_onboarding": "Eigen gegevens uit de introductie bewaren",
    "complete_review": "Beoordeling van Kamerstuk afronden",
    "confirm_departure": "Functies van iemand beëindigen",
    "confirm_fcc_begrotingsjaar": "Begrotingsjaar van FCC bevestigen",
    "deny_placement": "Teamverzoek afwijzen",
    "dismiss_departure": "Signaal over vertrek afwijzen",
    "confirm_klopt_dit": "Eigen functie en leidinggevende bevestigen",
    "dismiss_onboarding_feature": "Introductiestap wegklikken",
    "generate_link_code": "Koppelcode maken",
    "haal_stuk_weg": "Kamerstuk weghalen bij initiatief",
    "haal_uit_koelkast": "Casus uit de koelkast halen",
    "heropen_casus": "Casus heropenen",
    "hervat_debat": "Debat weer volgen",
    "ignore_reconciliation": "Dubbele eenheid negeren",
    "import_edges": "Verbindingen importeren",
    "import_nodes": "Onderwerpen importeren",
    "import_politieke_inputs": "Politieke inputs importeren",
    "import_rollen": "Rollen importeren",
    "maak_openbaar": "Onderzoeksverslag openbaar maken",
    "link_initiatief_onderwerp": "Onderwerp bij initiatief zetten",
    "manual_merge": "Organisatie-eenheden samenvoegen",
    "mark_all_notifications_read": "Alle meldingen als gelezen markeren",
    "mark_notification_read": "Melding als gelezen markeren",
    "mark_notifications_unread": "Meldingen terugzetten bij de nieuwe",
    "match_contacts": "Contacten bij opdracht zoeken en koppelen",
    "match_contacts_bulk": "Contacten bij alle opdrachten zoeken en koppelen",
    "merge_leads": "Leads samenvoegen",
    "merge_persons": "Personen samenvoegen",
    "merge_reconciliation": "Dubbele eenheden samenvoegen",
    "move_lead": "Lead verplaatsen",
    "nieuwe_plaat": "Nieuwe orgplaat maken en de vorige bevriezen",
    "parse_intake": "Tekst voor een lead laten lezen",
    "parse_lead_update": "Concept voor een update laten schrijven",
    "publish_casus": "Casus vrijgeven voor buiten",
    "publish_issue": "Antwoord op vraag vrijgeven voor buiten",
    "publish_update": "Update publiceren",
    "push_opdracht": "Opdracht naar FCC sturen",
    "put_plaat_toegang": "Kiezen welke eenheden de orgplaten zien",
    "react_to_message": "Reactie op bericht zetten of weghalen",
    "refresh_onboarding_features": "Introductiestappen opnieuw ophalen",
    "reject_edge": "Voorgestelde verbinding afwijzen",
    "pick_up_import": "Kamerstuk op iemands naam zetten",
    "reject_import": "Kamerstuk afwijzen",
    "reopen_import": "Kamerstuk opnieuw beoordelen",
    "reorder_casussoorten": "Volgorde van casussoorten wijzigen",
    "reorder_columns": "Volgorde van kolommen wijzigen",
    "reorder_issues": "Volgorde van vragen wijzigen",
    "reorder_leads": "Volgorde van leads wijzigen",
    "reorder_subtasks": "Volgorde van subtaken wijzigen",
    "reply_to_notification": "Bericht beantwoorden",
    "reprocess_imports": "Kamerstukken opnieuw verwerken",
    "request_placement": "Plaatsing aanvragen",
    "reset_suggested_edge": "Beoordeling van verbinding terugdraaien",
    "resolve_conflict": "Verschil met FCC oplossen",
    "request_all_syncs": "Alle bronnen van buiten ophalen",
    "request_sync": "Bron van buiten ophalen",
    "review_access_request": "Toegangsverzoek beoordelen",
    "revoke_role": "Rol intrekken",
    "send_message": "Bericht versturen",
    "set_default_email": "Standaard e-mailadres kiezen",
    "set_default_phone": "Standaard telefoonnummer kiezen",
    "start_debat": "Debat volgen in een nieuw kanaal",
    "stop_debat": "Stoppen met debat volgen",
    "stuur_weekbericht_voorbeeld": "Jezelf een voorbeeld van het weekbericht sturen",
    "sync_mij": "Mij in de Mattermost-kanalen van mijn eenheden zetten",
    "sync_persoon": "Persoon in de Mattermost-kanalen van de eigen eenheden zetten",
    "toggle_admin": "Beheerdersrecht wijzigen",
    "trek_openbaar_in": "Onderzoeksverslag niet meer openbaar maken",
    "trigger_import": "Kamerstukken ophalen",
    "trigger_orphan_handmatig_scan": "Dubbele eenheden zoeken",
    "trigger_sync": "Gegevens uit FCC ophalen",
    "unlink_initiatief_onderwerp": "Onderwerp weghalen bij initiatief",
    "unlink_mattermost": "Eigen Mattermost-koppeling verwijderen",
    "unpublish_casus": "Casus niet meer openbaar maken",
    "unpublish_issue": "Antwoord op vraag niet meer openbaar maken",
    "unpublish_update": "Publicatie van update intrekken",
    "update_weekbericht": "Eigen keuze voor het weekbericht over leads wijzigen",
    "update_suggested_edge": "Voorgestelde verbinding wijzigen",
    "wijs_casus_af": "Casus afwijzen",
    "zet_stuk_terug": "Kamerstuk terugzetten bij initiatief",
    "zet_in_koelkast": "Casus in de koelkast zetten",
}

# Reaches people outside Bouwmeester, or gives someone access. The card says so.
_NAAR_BUITEN = {"publish_casus", "publish_issue", "publish_update", "maak_openbaar"}
# Text for outside: whoever changes it on something published changes that too.
_PUBLIEKE_TEKST = {
    "body_public",
    "public_answer",
    "public_lessen",
    "public_resultaat",
    "public_summary",
    "public_title",
}
OP_PUBLIEKE_PAGINA = "Deze lead komt hierdoor op de publieke pagina."
_VERSTUURT = {
    "casus_kanaalbericht_opnieuw",
    "push_opdracht",
    "reply_to_notification",
    "send_message",
    "stuur_weekbericht_voorbeeld",
}
# Changes a lot at once, or what a source says from then on.
_VEEL_TEGELIJK = {
    "confirm_fcc_begrotingsjaar",
    "dismiss_departure",
    "ignore_reconciliation",
    "import_edges",
    "import_nodes",
    "import_politieke_inputs",
    "import_rollen",
    "request_all_syncs",
    "request_sync",
    "resolve_conflict",
    "trigger_sync",
}
_TOEGANG = {
    "add_contact",
    "add_eenheid",
    "add_kring_eenheid",
    "add_kring_svb",
    "add_lid",
    "add_member",
    "add_node_stakeholder",
    "add_person_email",
    "add_person_organisatie",
    "add_resource_permission",
    "add_teamlid",
    "add_whitelist_email",
    "approve_placement",
    "assign_role",
    "confirm_departure",
    "create_casus_channel",
    "create_initiatief_channel",
    "create_lead_channel",
    "create_lidmaatschap",
    "create_share",
    "create_kring",
    "deny_placement",
    "put_plaat_toegang",
    "request_placement",
    "review_access_request",
    "set_default_email",
    "start_casus",
    "sync_mij",
    "sync_persoon",
    "toggle_admin",
    "update_channel_link",
    "update_initiatief_settings",
    "update_kring",
    "update_eenheid_rol",
    "update_lid",
    "update_member_role",
    "update_node_stakeholder",
    "update_person_organisatie",
    "update_resource_permission",
}

VELDEN: dict[str, str] = {
    "activity_type": "Soort activiteit",
    "assignee_id": "Verantwoordelijke",
    "body_internal": "Interne tekst",
    "body_public": "Publieke tekst",
    "bron": "Bron",
    "brought_by_id": "Aangedragen door",
    "channel_name": "Kanaal",
    "color": "Kleur",
    "content": "Tekst",
    "current_rol": "Huidige rol",
    "description": "Beschrijving",
    "due_date": "Deadline",
    "edge_type_id": "Type verbinding",
    "forced": "Ook verwerken wat is tegengehouden",
    "from_node_id": "Van onderwerp",
    "from_node_type": "Van type onderwerp",
    "is_active_stage": "Actieve kolom",
    "is_admin": "Beheerder",
    "is_public_visible": "Zichtbaar op publieke pagina",
    "item_type": "Soort",
    "koppel_person_id": "Krijgt dit bestaande profiel",
    "mail_subject": "Onderwerp van mail",
    "message": "Bericht",
    "move_to": "Verplaatsen naar",
    "name": "Naam",
    "next_action": "Volgende actie",
    "next_action_date": "Datum volgende actie",
    "node_type": "Type onderwerp",
    "organisatie_eenheid_id": "Eenheid",
    "organization": "Organisatie",
    "parent_id": "Hoort onder",
    "person_id": "Persoon",
    "phone_number": "Telefoonnummer",
    "priority": "Prioriteit",
    "public_answer": "Publiek antwoord",
    "public_lessen": "Publieke lessen",
    "public_page_enabled": "Publieke pagina aan",
    "public_resultaat": "Publiek resultaat",
    "public_summary": "Publieke samenvatting",
    "public_title": "Publieke titel",
    "public_visible": "Zichtbaar op publieke pagina",
    "publish": "Meteen publiceren",
    "reason": "Reden",
    "role_id": "Rol",
    "source_id": "Verdwijnt in de ander",
    "source_ids": "Verdwijnen in de ander",
    "stage": "Kolom",
    "tag_name": "Tag",
    "target_id": "Blijft bestaan",
    "text": "Tekst",
    "title": "Titel",
    "to_node_id": "Naar onderwerp",
    "to_node_type": "Naar type onderwerp",
    "weight": "Gewicht",
}


def handeling(name: str, method: str, segment: str) -> str | None:
    """What a change does, in Dutch; ``None`` when nobody wrote it down yet."""
    if name in HANDELINGEN:
        return HANDELINGEN[name]
    onderwerp = ONDERWERPEN.get(segment)
    return f"{onderwerp} {_WERKWOORDEN[method]}" if onderwerp else None


def waarschuwing(name: str, method: str, values: dict) -> str | None:
    """What someone has to know before agreeing."""
    openbaar = any(
        values.get(field) is True
        for field in (
            "publish",
            "public_visible",
            "public_page_enabled",
            "is_public_visible",
        )
    )
    if name in _NAAR_BUITEN or openbaar:
        return "Dit is daarna buiten Bouwmeester te lezen."
    # An address is what someone signs in with; a manager or a place in the tree
    # decides who has a say over an eenheid.
    organisatie = name.endswith("_organisatie") and (
        values.get("manager_id")
        or values.get("add_manager_ids")
        or values.get("remove_manager_ids")
        or values.get("parent_id")
    )
    if name in _TOEGANG or values.get("email") or organisatie:
        return "Dit verandert wie waar toegang toe heeft."
    if name == "update_lead" and "initiatief_id" in values:
        return "Dit verandert wie de lead ziet."
    if name in _VERSTUURT:
        return "Dit wordt meteen verstuurd."
    if any(values.get(field) for field in _PUBLIEKE_TEKST):
        return "Wat al gepubliceerd is, verandert ook buiten Bouwmeester."
    if name in _VEEL_TEGELIJK:
        return "Dit is niet in één keer terug te draaien."
    if "merge" in name:
        return "Samenvoegen kun je niet ongedaan maken."
    if method == "DELETE" and not name.startswith(("unpublish", "heropen", "haal_uit")):
        return "Verwijderen kun je niet ongedaan maken."
    return None


def veldnaam(name: str) -> str:
    if name in VELDEN:
        return VELDEN[name]
    return name.removesuffix("_id").replace("_", " ").capitalize()
