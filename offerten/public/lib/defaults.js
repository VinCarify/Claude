// CARIFY Offerten & Verträge – neutral default settings.
//
// The repository is public: no company data lives here (no address, no prices, no references,
// none of CARIFY's own contract or offer wording). Everything below is generic copy written for
// this app. The real CARIFY settings and texts are imported once per browser from a private JSON
// file (Einstellungen → Importieren). Likewise the Preisschätzung ("pricing") starts with the public
// example values of lib/pricing.js until the private calculation file is imported.

"use strict";

globalThis.CarifyDefaults = (function () {
  const SCHEMA = "carify-offerten/1";

  const TEXTS_DE = {
    // ---- Offerte: Deckblatt
    coverIntro:
      "Mit dem Auto-Abo nutzen Unternehmen Fahrzeuge flexibel – ohne Kapitalbindung, ohne administrativen Aufwand und mit einer fixen Monatsrate.\n\n" +
      "Versicherung, Service, Reifen, Steuern und Registrierung sind inklusive. Sie fahren, wir kümmern uns um den Rest.\n\n" +
      "So bleibt Mobilität einfach, planbar und jederzeit anpassbar.",
    coverButton: "zur Offerte",
    coverClaim: "Auto-Abo für Unternehmen",

    // ---- Offerte: Begleitbrief
    letterTitle: "Ihre Offerte",
    letterBody:
      "{{briefanrede}}\n\n" +
      "Vielen Dank für Ihr Interesse an CARIFY.\n\n" +
      "Gerne finden Sie anbei die Offerte {{zum_fahrzeug}}. Zusätzlich sind folgende Informationen in der Offerte enthalten:\n\n" +
      "{{inhalt}}\n\n" +
      "Wir freuen uns auf Ihre Rückmeldung und eine partnerschaftliche Zusammenarbeit.\n\n" +
      "Freundliche Grüsse",
    letterContactLabel: "Kontakt:",
    salutationMr: "Sehr geehrter Herr {{nachname}}",
    salutationMrs: "Sehr geehrte Frau {{nachname}}",
    salutationNone: "Sehr geehrte Damen und Herren",
    salutationWordMr: "Herr",
    salutationWordMrs: "Frau",
    vehicleSingular: "zum gewünschten Fahrzeug",
    vehiclePlural: "zu den gewünschten Fahrzeugen",

    // ---- Offerte: Warum Auto-Abo
    whyTitle: "Warum ein Firmenwagen im Abo?",
    whyLead:
      "Das Auto-Abo schliesst die Lücke zwischen kurzfristiger Miete und langfristigem Leasing oder Kauf – mit der richtigen Balance aus Kosten, Flexibilität und Laufzeit.",
    whyChart: {
      yAxis: "Kosten (CHF)",
      xAxis: "Bindung (Laufzeit)",
      items: [
        { label: "Taxi / Uber", range: "Minuten – Stunden" },
        { label: "Car Sharing", range: "Stunden – Tage" },
        { label: "Miete", range: "Tage – Wochen" },
        { label: "Auto-Abo", range: "3 Monate – 4 Jahre" },
        { label: "Leasing", range: "3 – 5 Jahre" },
        { label: "Kauf", range: "5 – 10 Jahre" },
      ],
    },
    included: [
      { title: "Versicherung", text: "Inklusive, auf Wunsch mit reduziertem Selbstbehalt." },
      { title: "24h Pannendienst", text: "Hilfe rund um die Uhr, auch im Ausland." },
      { title: "Ersatzauto", text: "Bei einem Ausfall steht schnell ein Ersatz bereit." },
      { title: "Service & Unterhalt", text: "Service, Verschleiss und Reifen sind inklusive." },
      { title: "Steuern & Registrierung", text: "Wir erledigen Einlösung und Verkehrssteuern." },
    ],
    usps: [
      { title: "Schnell einsatzbereit", text: "Fahrzeuge sind kurzfristig verfügbar und bei Bedarf rasch ersetzt." },
      { title: "Volle Kostentransparenz", text: "Eine fixe All-inclusive-Monatsrate, keine Kapitalbindung, keine versteckten Kosten." },
      { title: "Maximale Flexibilität", text: "Fahrzeuge nur so lange nutzen, wie sie wirklich gebraucht werden." },
      { title: "Minimaler Aufwand", text: "Ein Ansprechpartner für alles, kein operativer Flottenaufwand." },
    ],

    // ---- Offerte: Zusatzoptionen (optionale Seite, z. B. Flex-Paket)
    optionsTitle: "Optionen für Geschäftskunden",
    optionsIntro: "",
    options: [],

    // ---- Offerte: Preistabelle
    pricesTitle: "Offerte",
    colVehicle: "Fahrzeug",
    colTerm: "Min. Laufzeit*",
    colKm: "KM**",
    colPriceExcl: "Preis exkl. MwSt.",
    colPriceIncl: "Preis inkl. MwSt.",
    colPrice: "Preis",
    colInsurance: "Insurance Upgrade",
    colPlan: "Fix / Flex",
    colStart: "Abobeginn",
    insuranceUpgradeNote: "Versicherungs-Upgrade + {{betrag}} CHF",
    insuranceUpgradeTerm: "Versicherungs-Upgrade + {{betrag}} CHF ({{monate}} Mte)",
    privateSurchargeNote: "Bei einer Privatbuchung kommt ein Zuschlag von {{betrag}} pro Monat dazu.",
    validityNote:
      "Diese {{indikativ}}Offerte ist {{gueltig_tage}} Tage gültig (bis {{gueltig_bis}}). {{mwst_hinweis}}\n" +
      "Die Fahrzeuge werden nicht automatisch reserviert. Nach Ablauf der Gültigkeit können sich die Preise ändern.",
    indicativeWord: "indikative ",
    vatExcl: "Alle Preise exkl. MwSt.",
    vatIncl: "Alle Preise inkl. MwSt.",
    vatBoth: "Preise exkl. und inkl. {{mwst_satz}} MwSt.",
    footnoteTerm: "* Mindestlaufzeit in Monaten, danach monatlich kündbar",
    footnoteKm: "** Kilometer pro Monat",
    bestPriceTitle: "",
    bestPriceText: "",
    footerClaim: "",

    // ---- Vertrag
    contractTitle: "Auto-Abo Vertrag",
    contractNumberLabel: "Vertrag Nr.",
    contractAdjustmentSuffix: " – Anpassung",
    contractTakeoverSubtitle: "Vertragsanpassung",
    contractVehiclesIntroAdjustment: "Die Anpassung betrifft diese Fahrzeuge:",
    contractVehiclesIntroTakeover: "Der Abo-Nehmer übernimmt diese bestehenden Abos:",
    contractFieldStartAdjustment: "Mindestlaufzeit bis",
    contractFieldStartTakeover: "Änderungsdatum",
    contractFieldVehicleId: "Fahrzeug-ID",
    contractEach: "je ",
    contractDownPaymentText: "Die Aborate berücksichtigt eine Anzahlung von **{{betrag}}** ({{mwst}}) und gilt während der Mindestlaufzeit.",
    contractBetween: "zwischen",
    contractCarifyAlias: "im Folgenden „CARIFY“",
    contractCustomerLabel: "Firma / jur. Person\nAnschrift",
    contractCustomerAlias: "im Folgenden „Abo-Nehmer“",
    contractCustomerNote: "",
    contractVehiclesIntro: "CARIFY stellt dem Abo-Nehmer diese Fahrzeuge zur Verfügung:",
    contractFieldModel: "Fahrzeugmodell",
    contractFieldStart: "Geplanter Abobeginn",
    contractFieldKm: "Kilometer-Package pro Monat",
    contractFieldTerm: "Mindestlaufzeit in Monaten",
    contractFieldInsurance: "Insurance-Package",
    contractFieldPackage: "Package Type",
    contractFieldPlan: "Fix / Flex",
    contractColQty: "Anzahl",
    contractColRate: "Aborate",
    contractColExtraKm: "Mehr-km (CHF/km)",
    contractReplacement:
      "Falls Fahrzeuge aus irgendeinem Grund nicht verfügbar sein sollten, bietet CARIFY eine angemessene Ersatzlösung an.",
    contractRateTitle: "Aborate",
    contractRateText:
      "Fahrzeug und Service sind mit einer monatlichen Aborate pro Fahrzeug abgegolten. {{aborate_satz}}{{aufpreis_satz}}\n" +
      "CARIFY stellt die Aborate monatlich in Rechnung; sie ist am ersten Tag jedes Abomonats zahlbar.\n" +
      "{{mehrkm_satz}} Nach der Mindestlaufzeit kann das Abo mit {{kuendigungsfrist}} Frist auf Ende eines Abomonats gekündigt werden.\n" +
      "Ergänzend gelten die AGB von CARIFY.",
    contractRateOne: "Diese beträgt **{{betrag}} pro Monat** ({{mwst}}).",
    contractRateEach: "Diese beträgt je Fahrzeug **{{betrag}} pro Monat** ({{mwst}}).",
    contractRateGroups: "Diese beträgt je Fahrzeug und Monat ({{mwst}}) {{liste}}.",
    contractRateFor: "**{{betrag}}** für {{modell}}",
    contractSurchargeText: "Zuzüglich je Fahrzeug und Monat ({{mwst}}) {{liste}}.",
    contractSurchargeInsurance: "**{{betrag}}** für das Versicherungs-Upgrade",
    contractSurchargePackage: "**{{betrag}}** für das {{paket}}-Paket",
    contractExtraKmOne: "Zusätzliche Kilometer kosten **{{betrag}} pro km** ({{mwst}}) und werden bei der Rückgabe abgerechnet.",
    contractExtraKmGroups: "Zusätzliche Kilometer werden bei der Rückgabe pro km ({{mwst}}) abgerechnet: {{liste}}.",
    contractRateTable: "Diese beträgt je Fahrzeug und Monat ({{mwst}}) gemäss der Aufstellung oben.",
    contractExtraKmTable: "Zusätzliche Kilometer werden bei der Rückgabe gemäss der Aufstellung oben pro km ({{mwst}}) abgerechnet.",
    contractVatExcl: "exkl. MwSt",
    contractVatIncl: "inkl. MwSt",
    listAnd: " und ",
    contractNoticeDays: "{{tage}} Tage",
    contractSignaturesTitle: "Unterschriften",
    contractSignCarify: "CARIFY",
    contractSignCarifyRole: "Firmenvertreter",
    contractSignCustomer: "Abo-Nehmer",
    contractSignPlaceDate: "Ort, Datum",
    contractSignName: "Name, Vorname",
    contractSignSignature: "Rechtsgültige Unterschrift",
    contractSignSignatureNote: "(zeichnungsberechtigt gemäss Handelsregister)",
    contractFootnote: "CARIFY kann für die Prüfung der Kreditwürdigkeit weitere Unterlagen verlangen.",


    // ---- E-Mail (Begleittext zum PDF)
    emailSubjectOffer: "Ihre CARIFY Offerte",
    emailSubjectFollowUp: "Ihre CARIFY Offerte vom {{datum}}",
    emailFollowUp:
      "{{briefanrede}}\n\n" +
      "Konnten Sie sich die Offerte vom {{datum}} schon ansehen? Bei Fragen, etwa zur Versicherung oder zum Kilometerpaket, helfe ich gerne weiter.\n\n" +
      "Die Fahrzeuge sind nicht reserviert. Nennen Sie mir Ihren Favoriten, dann bereite ich den Vertrag vor.\n\n" +
      "Freundliche Grüsse\n{{ansprechpartner}}",
    emailSubjectContract: "Ihr CARIFY Auto-Abo Vertrag",
    emailOffer:
      "{{briefanrede}}\n\n" +
      "Vielen Dank für das angenehme Gespräch. Wie besprochen sende ich Ihnen im Anhang Ihre Offerte {{zum_fahrzeug}}.\n\n" +
      "Die Offerte ist {{gueltig_tage}} Tage gültig. Bei Fragen bin ich gerne für Sie da.\n\n" +
      "Freundliche Grüsse\n{{ansprechpartner}}",
    emailContract:
      "{{briefanrede}}\n\n" +
      "Vielen Dank für Ihr Vertrauen. Im Anhang finden Sie Ihren Auto-Abo Vertrag. Bitte senden Sie uns diesen unterschrieben zurück.\n\n" +
      "Bei Fragen bin ich gerne für Sie da.\n\n" +
      "Freundliche Grüsse\n{{ansprechpartner}}",
  };

  const TEXTS_FR = {
    coverIntro:
      "Avec l’abonnement auto, les entreprises utilisent des véhicules en toute flexibilité – sans immobiliser de capital, sans charge administrative et avec une mensualité fixe.\n\n" +
      "L’assurance, le service, les pneus, les taxes et l’immatriculation sont inclus. Vous roulez, nous nous occupons du reste.\n\n" +
      "La mobilité reste simple, planifiable et adaptable à tout moment.",
    coverButton: "vers l’offre",
    coverClaim: "L’abonnement auto pour les entreprises",
    letterTitle: "Votre offre",
    letterBody:
      "{{briefanrede}}\n\n" +
      "Merci beaucoup pour votre intérêt pour CARIFY.\n\n" +
      "Vous trouverez ci-joint l’offre {{zum_fahrzeug}}. L’offre contient également les informations suivantes :\n\n" +
      "{{inhalt}}\n\n" +
      "Nous nous réjouissons de votre retour et d’une collaboration fructueuse.\n\n" +
      "Meilleures salutations",
    letterContactLabel: "Contact :",
    salutationMr: "Bonjour Monsieur {{nachname}},",
    salutationMrs: "Bonjour Madame {{nachname}},",
    salutationNone: "Madame, Monsieur,",
    salutationWordMr: "Monsieur",
    salutationWordMrs: "Madame",
    vehicleSingular: "pour le véhicule souhaité",
    vehiclePlural: "pour les véhicules souhaités",
    whyTitle: "Pourquoi une voiture d’entreprise en abonnement ?",
    whyLead:
      "L’abonnement auto comble le vide entre la location à court terme et le leasing ou l’achat à long terme – avec le bon équilibre entre coûts, flexibilité et durée.",
    whyChart: {
      yAxis: "Coûts (CHF)",
      xAxis: "Engagement (durée)",
      items: [
        { label: "Taxi / Uber", range: "minutes – heures" },
        { label: "Car sharing", range: "heures – jours" },
        { label: "Location", range: "jours – semaines" },
        { label: "Abonnement auto", range: "3 mois – 4 ans" },
        { label: "Leasing", range: "3 – 5 ans" },
        { label: "Achat", range: "5 – 10 ans" },
      ],
    },
    included: [
      { title: "Assurance", text: "Incluse, franchise réduite sur demande." },
      { title: "Dépannage 24h/24", text: "Assistance à toute heure, aussi à l’étranger." },
      { title: "Véhicule de remplacement", text: "En cas de panne, un remplacement est vite disponible." },
      { title: "Service & entretien", text: "Service, usure et pneus inclus." },
      { title: "Taxes & immatriculation", text: "Nous nous occupons de l’immatriculation et des taxes." },
    ],
    usps: [
      { title: "Rapidement disponible", text: "Véhicules disponibles à court terme et remplacés rapidement si besoin." },
      { title: "Transparence des coûts", text: "Une mensualité tout compris, sans immobilisation de capital ni frais cachés." },
      { title: "Flexibilité maximale", text: "Utiliser les véhicules seulement aussi longtemps que nécessaire." },
      { title: "Charge minimale", text: "Un seul interlocuteur, aucune gestion de flotte opérationnelle." },
    ],
    optionsTitle: "Options pour les entreprises",
    optionsIntro: "",
    options: [],
    pricesTitle: "Offre",
    colVehicle: "Véhicule",
    colTerm: "Durée min.*",
    colKm: "KM**",
    colPriceExcl: "Prix hors TVA",
    colPriceIncl: "Prix TVA incl.",
    colPrice: "Prix",
    colInsurance: "Upgrade assurance",
    colPlan: "Fix / Flex",
    colStart: "Début",
    insuranceUpgradeNote: "Upgrade assurance + {{betrag}} CHF",
    insuranceUpgradeTerm: "Upgrade assurance + {{betrag}} CHF ({{monate}} mois)",
    privateSurchargeNote: "Pour une réservation privée, un supplément de {{betrag}} par mois s’ajoute.",
    validityNote:
      "Cette offre {{indikativ}}est valable {{gueltig_tage}} jours (jusqu’au {{gueltig_bis}}). {{mwst_hinweis}}\n" +
      "Les véhicules ne sont pas réservés automatiquement. Les prix peuvent changer après l’échéance.",
    indicativeWord: "indicative ",
    vatExcl: "Tous les prix hors TVA.",
    vatIncl: "Tous les prix TVA incluse.",
    vatBoth: "Prix hors TVA et TVA {{mwst_satz}} incluse.",
    footnoteTerm: "* Durée minimale en mois, ensuite résiliable chaque mois",
    footnoteKm: "** Kilomètres par mois",
    bestPriceTitle: "",
    bestPriceText: "",
    footerClaim: "",
    contractTitle: "Contrat d’abonnement auto",
    contractNumberLabel: "Contrat n°",
    contractAdjustmentSuffix: " – avenant",
    contractTakeoverSubtitle: "Avenant au contrat",
    contractVehiclesIntroAdjustment: "Concernant les véhicules suivants de CARIFY :",
    contractVehiclesIntroTakeover: "L’abonné reprend les véhicules suivants :",
    contractFieldStartAdjustment: "Durée minimale jusqu’au",
    contractFieldStartTakeover: "Date de modification",
    contractFieldVehicleId: "ID du véhicule",
    contractEach: "",
    contractDownPaymentText: "La mensualité tient compte d’un acompte de **{{betrag}}** ({{mwst}}) et s’applique pendant la durée minimale.",
    contractBetween: "entre",
    contractCarifyAlias: "ci-après « CARIFY »",
    contractCustomerLabel: "Entreprise / pers. morale\nAdresse",
    contractCustomerAlias: "ci-après « l’abonné »",
    contractCustomerNote: "",
    contractVehiclesIntro: "CARIFY met ces véhicules à la disposition de l’abonné :",
    contractFieldModel: "Modèle du véhicule",
    contractFieldStart: "Début prévu de l’abonnement",
    contractFieldKm: "Forfait kilométrique par mois",
    contractFieldTerm: "Durée minimale en mois",
    contractFieldInsurance: "Package d’assurance",
    contractFieldPackage: "Type de package",
    contractFieldPlan: "Fix / Flex",
    contractColQty: "Nombre",
    contractColRate: "Mensualité",
    contractColExtraKm: "Km suppl. (CHF/km)",
    contractReplacement:
      "Si des véhicules ne devaient pas être disponibles pour quelque raison que ce soit, CARIFY propose une solution de remplacement appropriée.",
    contractRateTitle: "Mensualité",
    contractRateText:
      "Le véhicule et le service sont couverts par une mensualité par véhicule. {{aborate_satz}}{{aufpreis_satz}}\n" +
      "CARIFY facture la mensualité chaque mois ; elle est payable le premier jour de chaque mois d’abonnement.\n" +
      "{{mehrkm_satz}} Après la durée minimale, l’abonnement peut être résilié avec un préavis de {{kuendigungsfrist}} pour la fin d’un mois d’abonnement.\n" +
      "Les conditions générales (CG) de CARIFY s’appliquent.",
    contractRateOne: "Celle-ci s’élève à **{{betrag}} par mois** ({{mwst}}).",
    contractRateEach: "Celle-ci s’élève par véhicule à **{{betrag}} par mois** ({{mwst}}).",
    contractRateGroups: "Celle-ci s’élève par véhicule et par mois ({{mwst}}) à {{liste}}.",
    contractRateFor: "**{{betrag}}** pour {{modell}}",
    contractSurchargeText: "En sus, par véhicule et par mois ({{mwst}}) : {{liste}}.",
    contractSurchargeInsurance: "**{{betrag}}** pour l’upgrade d’assurance",
    contractSurchargePackage: "**{{betrag}}** pour le package {{paket}}",
    contractExtraKmOne: "Chaque kilomètre supplémentaire coûte **{{betrag}}** ({{mwst}}) et est décompté à la restitution.",
    contractExtraKmGroups: "Les kilomètres supplémentaires sont décomptés par km à la restitution ({{mwst}}) : {{liste}}.",
    contractRateTable: "Celle-ci s’élève par véhicule et par mois ({{mwst}}) aux montants indiqués ci-dessus.",
    contractExtraKmTable: "Les kilomètres supplémentaires sont décomptés par km à la restitution ({{mwst}}) selon le tableau ci-dessus.",
    contractVatExcl: "hors TVA",
    contractVatIncl: "TVA incluse",
    listAnd: " et ",
    contractNoticeDays: "{{tage}} jours",
    contractSignaturesTitle: "Signatures",
    contractSignCarify: "CARIFY",
    contractSignCarifyRole: "Représentant de l’entreprise",
    contractSignCustomer: "Abonné",
    contractSignPlaceDate: "Lieu, date",
    contractSignName: "Nom, prénom",
    contractSignSignature: "Signature juridiquement valable",
    contractSignSignatureNote: "(autorisé·e à signer selon le registre du commerce)",
    contractFootnote: "CARIFY peut demander d’autres documents pour vérifier la solvabilité.",
    emailSubjectOffer: "Votre offre CARIFY",
    emailSubjectFollowUp: "Votre offre CARIFY du {{datum}}",
    emailFollowUp:
      "{{briefanrede}}\n\n" +
      "Avez-vous déjà pu consulter l’offre du {{datum}} ? Je réponds volontiers à vos questions, par exemple sur l’assurance ou le forfait kilométrique.\n\n" +
      "Les véhicules ne sont pas réservés. Indiquez-moi votre favori et je prépare le contrat.\n\n" +
      "Meilleures salutations\n{{ansprechpartner}}",
    emailSubjectContract: "Votre contrat d’abonnement auto CARIFY",
    emailOffer:
      "{{briefanrede}}\n\n" +
      "Merci pour notre agréable échange. Comme convenu, vous trouverez en annexe votre offre {{zum_fahrzeug}}.\n\n" +
      "L’offre est valable {{gueltig_tage}} jours. Je reste volontiers à votre disposition pour toute question.\n\n" +
      "Meilleures salutations\n{{ansprechpartner}}",
    emailContract:
      "{{briefanrede}}\n\n" +
      "Merci pour votre confiance. Vous trouverez en annexe votre contrat d’abonnement auto. Merci de nous le retourner signé.\n\n" +
      "Je reste volontiers à votre disposition pour toute question.\n\n" +
      "Meilleures salutations\n{{ansprechpartner}}",
  };

  // Italian: Swiss business Italian (servizio, ditta, registro di commercio, CG, disdicibile), courtesy
  // form ("Lei", capitalised: La, Le, Sua). Same keys, placeholders, markup and list lengths as
  // TEXTS_DE (checked by test/model.test.mjs). Contract wording kept as short as the German one, so
  // Italian contracts get the same type size (test/e2e.mjs, italianLayoutFlow).
  const TEXTS_IT = {
    coverIntro:
      "Con l’abbonamento auto le aziende utilizzano i veicoli in modo flessibile – senza immobilizzare capitale, senza oneri amministrativi e con un canone mensile fisso.\n\n" +
      "Assicurazione, manutenzione, pneumatici, imposte e immatricolazione sono inclusi. Basta mettersi al volante: al resto pensiamo noi.\n\n" +
      "Così la mobilità resta semplice, pianificabile e adattabile in ogni momento.",
    coverButton: "all’offerta",
    coverClaim: "L’abbonamento auto per le aziende",
    letterTitle: "La Sua offerta",
    letterBody:
      "{{briefanrede}}\n\n" +
      "La ringraziamo per il Suo interesse nei confronti di CARIFY.\n\n" +
      "Con piacere Le sottoponiamo la nostra offerta {{zum_fahrzeug}}. L’offerta contiene inoltre le seguenti informazioni:\n\n" +
      "{{inhalt}}\n\n" +
      "Restiamo in attesa di un Suo riscontro e saremo lieti di avviare una proficua collaborazione.\n\n" +
      "Cordiali saluti",
    letterContactLabel: "Contatto:",
    salutationMr: "Gentile signor {{nachname}},",
    salutationMrs: "Gentile signora {{nachname}},",
    salutationNone: "Gentili signore e signori,",
    salutationWordMr: "Signor",
    salutationWordMrs: "Signora",
    vehicleSingular: "per il veicolo desiderato",
    vehiclePlural: "per i veicoli desiderati",
    whyTitle: "Perché un’auto aziendale in abbonamento?",
    whyLead:
      "L’abbonamento auto colma il divario tra il noleggio a breve termine e il leasing o l’acquisto a lungo termine – con il giusto equilibrio tra costi, flessibilità e durata.",
    whyChart: {
      yAxis: "Costi (CHF)",
      xAxis: "Vincolo (durata)",
      items: [
        { label: "Taxi / Uber", range: "minuti – ore" },
        { label: "Car sharing", range: "ore – giorni" },
        { label: "Noleggio", range: "giorni – settimane" },
        { label: "Abbonamento auto", range: "3 mesi – 4 anni" },
        { label: "Leasing", range: "3 – 5 anni" },
        { label: "Acquisto", range: "5 – 10 anni" },
      ],
    },
    included: [
      { title: "Assicurazione", text: "Inclusa, su richiesta con franchigia ridotta." },
      { title: "Assistenza stradale 24h", text: "Aiuto a qualsiasi ora, anche all’estero." },
      { title: "Veicolo sostitutivo", text: "In caso di guasto, un altro veicolo è pronto in tempi brevi." },
      { title: "Servizio e manutenzione", text: "Servizio, parti soggette a usura e pneumatici sono inclusi." },
      { title: "Imposte e immatricolazione", text: "Ci occupiamo noi di immatricolazione e imposte di circolazione." },
    ],
    usps: [
      { title: "Subito operativi", text: "Veicoli disponibili con breve preavviso e, se necessario, sostituiti rapidamente." },
      { title: "Piena trasparenza dei costi", text: "Un canone mensile fisso tutto compreso, nessun capitale immobilizzato, nessun costo nascosto." },
      { title: "Massima flessibilità", text: "Utilizzare i veicoli solo finché servono davvero." },
      { title: "Minimo sforzo", text: "Un unico interlocutore per tutto, nessuna gestione operativa della flotta." },
    ],
    optionsTitle: "Opzioni per i clienti aziendali",
    optionsIntro: "",
    options: [],
    pricesTitle: "Offerta",
    colVehicle: "Veicolo",
    colTerm: "Durata min.*",
    colKm: "KM**",
    colPriceExcl: "Prezzo IVA esclusa",
    colPriceIncl: "Prezzo IVA inclusa",
    colPrice: "Prezzo",
    colInsurance: "Upgrade assicurativo",
    colPlan: "Fix / Flex",
    colStart: "Inizio",
    insuranceUpgradeNote: "Upgrade assicurativo + {{betrag}} CHF",
    insuranceUpgradeTerm: "Upgrade assicurativo + {{betrag}} CHF ({{monate}} mesi)",
    privateSurchargeNote: "In caso di prenotazione privata si aggiunge un supplemento di {{betrag}} al mese.",
    validityNote:
      "Questa offerta {{indikativ}}è valida per {{gueltig_tage}} giorni (fino al {{gueltig_bis}}). {{mwst_hinweis}}\n" +
      "I veicoli non vengono riservati automaticamente. Dopo la scadenza i prezzi possono variare.",
    indicativeWord: "indicativa ",
    vatExcl: "Tutti i prezzi IVA esclusa.",
    vatIncl: "Tutti i prezzi IVA inclusa.",
    vatBoth: "Prezzi IVA esclusa e IVA {{mwst_satz}} inclusa.",
    footnoteTerm: "* Durata minima in mesi, poi disdicibile di mese in mese",
    footnoteKm: "** Chilometri al mese",
    bestPriceTitle: "",
    bestPriceText: "",
    footerClaim: "",
    contractTitle: "Contratto d’abbonamento auto",
    contractNumberLabel: "Contratto n.",
    contractAdjustmentSuffix: " – modifica",
    contractTakeoverSubtitle: "Modifica del contratto",
    contractVehiclesIntroAdjustment: "La modifica riguarda i seguenti veicoli:",
    contractVehiclesIntroTakeover: "L’abbonato subentra nei seguenti abbonamenti esistenti:",
    contractFieldStartAdjustment: "Fine della durata minima",
    contractFieldStartTakeover: "Data della modifica",
    contractFieldVehicleId: "ID veicolo",
    contractEach: "",
    contractDownPaymentText: "Il canone tiene conto di un anticipo di **{{betrag}}** ({{mwst}}) e vale per tutta la durata minima.",
    contractBetween: "tra",
    contractCarifyAlias: "di seguito «CARIFY»",
    contractCustomerLabel: "Ditta / persona giuridica\nIndirizzo",
    contractCustomerAlias: "di seguito «abbonato»",
    contractCustomerNote: "",
    contractVehiclesIntro: "CARIFY mette a disposizione dell’abbonato i seguenti veicoli:",
    contractFieldModel: "Modello del veicolo",
    contractFieldStart: "Inizio previsto dell’abbonamento",
    contractFieldKm: "Pacchetto km al mese",
    contractFieldTerm: "Durata minima in mesi",
    contractFieldInsurance: "Pacchetto assicurativo",
    contractFieldPackage: "Tipo di pacchetto",
    contractFieldPlan: "Fix / Flex",
    contractColQty: "Quantità",
    contractColRate: "Canone",
    contractColExtraKm: "Km suppl. (CHF/km)",
    contractReplacement:
      "Qualora, per qualsiasi motivo, i veicoli non fossero disponibili, CARIFY propone una soluzione sostitutiva adeguata.",
    contractRateTitle: "Canone mensile",
    contractRateText:
      "Il veicolo e i servizi sono compresi in un canone mensile per veicolo. {{aborate_satz}}{{aufpreis_satz}}\n" +
      "CARIFY fattura il canone ogni mese; è pagabile il primo giorno di ogni mese di abbonamento.\n" +
      "{{mehrkm_satz}} Trascorsa la durata minima, l’abbonamento è disdicibile con un preavviso di {{kuendigungsfrist}} per la fine di un mese di abbonamento.\n" +
      "Si applicano inoltre le condizioni generali (CG) di CARIFY.",
    contractRateOne: "Il canone ammonta a **{{betrag}} al mese** ({{mwst}}).",
    contractRateEach: "Per ogni veicolo il canone ammonta a **{{betrag}} al mese** ({{mwst}}).",
    contractRateGroups: "Il canone per veicolo ({{mwst}}) ammonta a {{liste}}.",
    contractRateFor: "**{{betrag}}** per {{modell}}",
    contractSurchargeText: "Si aggiungono, per veicolo e al mese ({{mwst}}), {{liste}}.",
    contractSurchargeInsurance: "**{{betrag}}** per l’upgrade assicurativo",
    contractSurchargePackage: "**{{betrag}}** per il pacchetto {{paket}}",
    contractExtraKmOne: "I chilometri supplementari costano **{{betrag}} per km** ({{mwst}}) e sono fatturati alla riconsegna.",
    contractExtraKmGroups: "I chilometri supplementari sono fatturati per km alla riconsegna ({{mwst}}): {{liste}}.",
    contractRateTable: "Gli importi per veicolo ({{mwst}}) sono indicati nella tabella qui sopra.",
    contractExtraKmTable: "I chilometri supplementari sono fatturati per km alla riconsegna ({{mwst}}) secondo la tabella.",
    contractVatExcl: "IVA esclusa",
    contractVatIncl: "IVA inclusa",
    listAnd: " e ",
    contractNoticeDays: "{{tage}} giorni",
    contractSignaturesTitle: "Firme",
    contractSignCarify: "CARIFY",
    contractSignCarifyRole: "Rappresentante dell’azienda",
    contractSignCustomer: "Abbonato",
    contractSignPlaceDate: "Luogo, data",
    contractSignName: "Cognome, nome",
    contractSignSignature: "Firma giuridicamente valida",
    contractSignSignatureNote: "(con diritto di firma secondo il registro di commercio)",
    contractFootnote: "Per la verifica della solvibilità CARIFY può richiedere ulteriori documenti.",
    emailSubjectOffer: "La Sua offerta CARIFY",
    emailSubjectFollowUp: "La Sua offerta CARIFY del {{datum}}",
    emailFollowUp:
      "{{briefanrede}}\n\n" +
      "Ha già avuto modo di dare un’occhiata all’offerta del {{datum}}? Per qualsiasi domanda, ad esempio sull’assicurazione o sul pacchetto chilometrico, resto a Sua disposizione.\n\n" +
      "I veicoli non sono riservati. Mi faccia sapere quale preferisce e Le preparo il contratto.\n\n" +
      "Cordiali saluti\n{{ansprechpartner}}",
    emailSubjectContract: "Il Suo contratto d’abbonamento auto CARIFY",
    emailOffer:
      "{{briefanrede}}\n\n" +
      "La ringrazio per la piacevole conversazione. Come concordato, Le invio in allegato la Sua offerta {{zum_fahrzeug}}.\n\n" +
      "L’offerta è valida per {{gueltig_tage}} giorni. Per qualsiasi domanda resto a Sua disposizione.\n\n" +
      "Cordiali saluti\n{{ansprechpartner}}",
    emailContract:
      "{{briefanrede}}\n\n" +
      "La ringrazio per la fiducia. In allegato Le invio il Suo contratto d’abbonamento auto, che La prego di restituirci firmato.\n\n" +
      "Per qualsiasi domanda resto a Sua disposizione.\n\n" +
      "Cordiali saluti\n{{ansprechpartner}}",
  };

  const TEXTS_EN = {
    coverIntro:
      "With a car subscription, companies use vehicles flexibly – no capital tied up, no administrative effort and one fixed monthly rate.\n\n" +
      "Insurance, service, tyres, taxes and registration are included. You drive, we take care of the rest.\n\n" +
      "Mobility stays simple, predictable and adjustable at any time.",
    coverButton: "to the offer",
    coverClaim: "Car subscription for companies",
    letterTitle: "Your offer",
    letterBody:
      "{{briefanrede}}\n\n" +
      "Thank you very much for your interest in CARIFY.\n\n" +
      "Please find attached the offer {{zum_fahrzeug}}. The offer also contains the following information:\n\n" +
      "{{inhalt}}\n\n" +
      "We look forward to hearing from you and to a successful partnership.\n\n" +
      "Kind regards",
    letterContactLabel: "Contact:",
    salutationMr: "Dear Mr {{nachname}}",
    salutationMrs: "Dear Ms {{nachname}}",
    salutationNone: "Dear Sir or Madam",
    salutationWordMr: "Mr",
    salutationWordMrs: "Ms",
    vehicleSingular: "for the requested vehicle",
    vehiclePlural: "for the requested vehicles",
    whyTitle: "Why a company car on subscription?",
    whyLead:
      "A car subscription closes the gap between short-term rental and long-term leasing or purchase – with the right balance of cost, flexibility and duration.",
    whyChart: {
      yAxis: "Cost (CHF)",
      xAxis: "Commitment (duration)",
      items: [
        { label: "Taxi / Uber", range: "minutes – hours" },
        { label: "Car sharing", range: "hours – days" },
        { label: "Rental", range: "days – weeks" },
        { label: "Car subscription", range: "3 months – 4 years" },
        { label: "Leasing", range: "3 – 5 years" },
        { label: "Purchase", range: "5 – 10 years" },
      ],
    },
    included: [
      { title: "Insurance", text: "Included, reduced excess on request." },
      { title: "24h roadside assistance", text: "Help around the clock, also abroad." },
      { title: "Replacement car", text: "If a car is out of service, a replacement is quickly available." },
      { title: "Service & maintenance", text: "Service, wear and tyres are included." },
      { title: "Taxes & registration", text: "We handle registration and road taxes." },
    ],
    usps: [
      { title: "Ready fast", text: "Vehicles are available at short notice and replaced quickly if needed." },
      { title: "Full cost transparency", text: "One all-inclusive monthly rate, no capital tied up, no hidden costs." },
      { title: "Maximum flexibility", text: "Use vehicles only as long as you really need them." },
      { title: "Minimal effort", text: "One contact for everything, no operational fleet work." },
    ],
    optionsTitle: "Options for business customers",
    optionsIntro: "",
    options: [],
    pricesTitle: "Offer",
    colVehicle: "Vehicle",
    colTerm: "Min. term*",
    colKm: "KM**",
    colPriceExcl: "Price excl. VAT",
    colPriceIncl: "Price incl. VAT",
    colPrice: "Price",
    colInsurance: "Insurance upgrade",
    colPlan: "Fix / Flex",
    colStart: "Start",
    insuranceUpgradeNote: "Insurance upgrade + {{betrag}} CHF",
    insuranceUpgradeTerm: "Insurance upgrade + {{betrag}} CHF ({{monate}} mo.)",
    privateSurchargeNote: "For a private booking, a surcharge of {{betrag}} per month applies.",
    validityNote:
      "This {{indikativ}}offer is valid for {{gueltig_tage}} days (until {{gueltig_bis}}). {{mwst_hinweis}}\n" +
      "The vehicles are not reserved automatically. Prices may change after the offer has expired.",
    indicativeWord: "indicative ",
    vatExcl: "All prices excl. VAT.",
    vatIncl: "All prices incl. VAT.",
    vatBoth: "Prices excl. and incl. {{mwst_satz}} VAT.",
    footnoteTerm: "* Minimum term in months, cancellable monthly afterwards",
    footnoteKm: "** Kilometres per month",
    bestPriceTitle: "",
    bestPriceText: "",
    footerClaim: "",
    contractTitle: "Car Subscription Contract",
    contractNumberLabel: "Contract no.",
    contractAdjustmentSuffix: " – adjustment",
    contractTakeoverSubtitle: "Contract adjustment",
    contractVehiclesIntroAdjustment: "The adjustment concerns these vehicles:",
    contractVehiclesIntroTakeover: "The Subscriber takes over the following vehicles:",
    contractFieldStartAdjustment: "Minimum term until",
    contractFieldStartTakeover: "Date of change",
    contractFieldVehicleId: "Vehicle ID",
    contractEach: "",
    contractDownPaymentText: "The fee takes into account a down payment of **{{betrag}}** ({{mwst}}) and applies during the minimum term.",
    contractBetween: "between",
    contractCarifyAlias: "“CARIFY” in the following",
    contractCustomerLabel: "Company / legal person\nAddress",
    contractCustomerAlias: "the “Subscriber” in the following",
    contractCustomerNote: "",
    contractVehiclesIntro: "CARIFY provides the Subscriber with these vehicles:",
    contractFieldModel: "Vehicle / type",
    contractFieldStart: "Desired subscription start",
    contractFieldKm: "Kilometre package per month",
    contractFieldTerm: "Minimum duration in months",
    contractFieldInsurance: "Insurance package",
    contractFieldPackage: "Package type",
    contractFieldPlan: "Fix / Flex",
    contractColQty: "Qty",
    contractColRate: "Monthly rate",
    contractColExtraKm: "Extra km (CHF/km)",
    contractReplacement:
      "If, for any reason, a vehicle becomes unavailable, CARIFY provides an appropriate alternative solution.",
    contractRateTitle: "Subscription fee",
    contractRateText:
      "Vehicle and service are covered by one monthly fee per vehicle. {{aborate_satz}}{{aufpreis_satz}}\n" +
      "CARIFY invoices the fee every month; it is payable on the first day of each subscription month.\n" +
      "{{mehrkm_satz}} After the minimum term, the subscription can be cancelled with {{kuendigungsfrist}} notice to the end of a subscription month.\n" +
      "CARIFY’s general terms and conditions apply.",
    contractRateOne: "This amounts to **{{betrag}} per month** ({{mwst}}).",
    contractRateEach: "This amounts to **{{betrag}} per vehicle and month** ({{mwst}}).",
    contractRateGroups: "Per vehicle and month ({{mwst}}) this amounts to {{liste}}.",
    contractRateFor: "**{{betrag}}** for {{modell}}",
    contractSurchargeText: "Plus, per vehicle and month ({{mwst}}), {{liste}}.",
    contractSurchargeInsurance: "**{{betrag}}** for the insurance upgrade",
    contractSurchargePackage: "**{{betrag}}** for the {{paket}} package",
    contractExtraKmOne: "Each extra kilometre costs **{{betrag}}** ({{mwst}}) and is settled when the vehicle is returned.",
    contractExtraKmGroups: "Extra kilometres are settled per km when the vehicle is returned ({{mwst}}): {{liste}}.",
    contractRateTable: "This amounts per vehicle and month ({{mwst}}) to the rates listed above.",
    contractExtraKmTable: "Extra kilometres are settled per km when the vehicle is returned ({{mwst}}) at the rates listed above.",
    contractVatExcl: "excl. VAT",
    contractVatIncl: "incl. VAT",
    listAnd: " and ",
    contractNoticeDays: "{{tage}} days",
    contractSignaturesTitle: "Signatures",
    contractSignCarify: "CARIFY",
    contractSignCarifyRole: "Company representative",
    contractSignCustomer: "Subscriber",
    contractSignPlaceDate: "Location, date",
    contractSignName: "Name, first name",
    contractSignSignature: "Legally valid signature",
    contractSignSignatureNote: "(authorised to sign according to the commercial register)",
    contractFootnote: "CARIFY may ask for further documents to check creditworthiness.",
    emailSubjectOffer: "Your CARIFY offer",
    emailSubjectFollowUp: "Your CARIFY offer of {{datum}}",
    emailFollowUp:
      "{{briefanrede}}\n\n" +
      "Have you had a chance to look at the offer of {{datum}}? I am happy to answer any questions, for example about insurance or the kilometre package.\n\n" +
      "The vehicles are not reserved. Let me know your favourite and I will prepare the contract.\n\n" +
      "Kind regards\n{{ansprechpartner}}",
    emailSubjectContract: "Your CARIFY car subscription contract",
    emailOffer:
      "{{briefanrede}}\n\n" +
      "Thank you for the pleasant conversation. As discussed, please find attached your offer {{zum_fahrzeug}}.\n\n" +
      "The offer is valid for {{gueltig_tage}} days. Please let me know if you have any questions.\n\n" +
      "Kind regards\n{{ansprechpartner}}",
    emailContract:
      "{{briefanrede}}\n\n" +
      "Thank you for your trust. Please find attached your car subscription contract. Kindly return it to us signed.\n\n" +
      "Please let me know if you have any questions.\n\n" +
      "Kind regards\n{{ansprechpartner}}",
  };

  function settings() {
    return {
      schema: SCHEMA,
      label: "Standard (ohne Firmendaten)",
      company: {
        name: "CARIFY",
        legalName: "",
        street: "",
        zip: "",
        city: "",
        country: "CH",
        web: "",
      },
      team: [],
      defaults: {
        terms: [3, 6, 12, 18, 24, 36, 48],
        kmPackages: [500, 750, 1000, 1750, 2500, 3000],
        vatRate: 8.1,
        offerValidityDays: 5,
        offerIndicative: true,
        vatMode: "excl",
        insuranceDisplay: "none",
        extraKmRate: null,
        noticePeriod: 14,
        insurancePackages: [],
        packageTypes: [],
      },
      branding: {
        logo: "",
        coverImage: "",
        // "bottom": image below the text. "page": like the Canva template – the image is a layer
        // over the page area below the logo row (794 × 916 px), the text sits on top of it.
        coverLayout: "bottom",
        chartImage: "",
        whyImage: "",
        references: [],
        referenceLogos: [],
        badges: [],
      },
      catalog: [],
      // Preisschätzung: example values ({ example: true, label: "Beispielwerte", … }). lib/pricing.js
      // loads before this file; read here on every call, so each settings object gets its own copy.
      pricing: globalThis.CarifyPricing.defaultParams(),
      // fresh copies: settings get edited in place and must never change the built-in defaults
      texts: JSON.parse(JSON.stringify({ de: TEXTS_DE, fr: TEXTS_FR, it: TEXTS_IT, en: TEXTS_EN })),
    };
  }

  return { SCHEMA, settings };
})();
