export function createDefaultSlides() {
  return [
    {
      id: 'slide-1-branch-poll',
      type: 'poll',
      title: 'Welche Außenstelle bzw. Uni-Stadt vertrittst du heute?',
      subtitle: 'Warm-up zum Ankommen – noch ohne Punkte',
      allowMultiple: false,
      options: [
        'Innsbruck',
        'Wien',
        'Graz',
        'Salzburg',
        'Bologna',
        'BBB (Bozen – Brixen – Bruneck)',
        'Andere Stadt / Nur fürs Buffet da'
      ]
    },
    {
      id: 'slide-2-mood-cloud',
      type: 'wordcloud',
      title: 'In einem Wort: Wie geht’s dir nach dieser Vollversammlung?',
      subtitle: 'Bis zu 3 Begriffe einsenden – live auf dem Beamer',
      maxEntriesPerPlayer: 3,
      placeholder: 'z. B. motiviert, hungrig, gespannt …'
    },
    {
      id: 'slide-3-founding-quiz',
      type: 'quiz',
      title: 'Wann und wo wurde die sh.asus gegründet?',
      subtitle: 'Runde 1: Geschichte & Wurzeln der Südtiroler Hochschülerschaft',
      options: [
        '15. April 1955 im Gasthof „Sargant“ (Bozner Bindergasse)',
        '12. Oktober 1968 an der Universität Innsbruck',
        '3. Mai 1951 im Bozner Rathaus',
        '19. September 1972 in Wien'
      ],
      correctIndex: 0,
      durationSec: 25,
      explanation: 'Am 15. April 1955 trafen sich rund 300 Studierende im Gasthof „Sargant“ in der Bozner Bindergasse zur Gründung; geistiger Wegbereiter war Schulamtsleiter Josef Ferrari.'
    },
    {
      id: 'slide-4-skolast-quiz',
      type: 'quiz',
      title: 'Wie hieß unsere Studierendenzeitung „skolast“ bei ihrer ersten Ausgabe im Februar 1956?',
      subtitle: 'Schnelle Antworten bringen bis zu 1.000 Punkte!',
      options: [
        'Der fahrende Skolast',
        'Südtiroler Studentenblatt',
        'Bozner Hochschul-Echo',
        'Alpen-Skolast'
      ],
      correctIndex: 0,
      durationSec: 25,
      explanation: 'Die älteste bis heute erscheinende Studierendenzeitschrift Südtirols startete im Februar 1956 unter dem Titel „Der fahrende Skolast“.'
    },
    {
      id: 'slide-5-ladin-quiz',
      type: 'quiz',
      title: 'Wie lautet der offizielle ladinische Name der Südtiroler Hochschülerschaft?',
      subtitle: 'Dreisprachigkeit auf Südtiroler Art',
      options: [
        'Lia di studenc dl’université de südtirol',
        'Uniun di scolars ladins',
        'Assoziaziun universitara ladina',
        'Cunsëi di studënc de Bulsan'
      ],
      correctIndex: 0,
      durationSec: 25,
      explanation: 'Offiziell trägt der Verein auch den ladinischen Namen „lia di studenc dl’université de südtirol“ (italienisch: associazione universitaria sudtirolese).'
    },
    {
      id: 'slide-6-students-estimate',
      type: 'estimate',
      title: 'Wie viele Südtiroler Studierende im In- und Ausland vertritt die sh.asus ungefähr?',
      subtitle: 'Schätzfrage: Je näher am Zielwert, desto mehr Punkte (max. 1.000)',
      min: 1000,
      max: 35000,
      step: 500,
      correctValue: 15000,
      unit: 'Studierende',
      durationSec: 25,
      explanation: 'Rund 15.000 Südtiroler Studierende lernen an Universitäten und Hochschulen in Italien, Österreich und weltweit.'
    },
    {
      id: 'slide-7-priorities-ranking',
      type: 'ranking',
      title: 'Wofür soll sich der neue Vorstand im kommenden Jahr am stärksten einsetzen?',
      subtitle: 'Wähle deine Top 3 Prioritäten in Reihenfolge (1. = wichtigste)',
      maxSelect: 3,
      items: [
        'Studienbeihilfe-Beratung & Bürokratiehilfe',
        'Wohnen, Mobilität & Bildungspolitik',
        'Kultur, Partys & Sportevents',
        'Vernetzung der Außenstellen & Buden',
        'skolast & kritische Öffentlichkeitsarbeit',
        'Psychologische & soziale Unterstützungsangebote'
      ]
    },
    {
      id: 'slide-8-branches-quiz',
      type: 'quiz',
      title: 'Welche Universitätsstadt hat aktuell KEINE offizielle sh.asus-Außenstelle?',
      subtitle: 'Runde 2: Außenstellen & Vereinsleben',
      options: [
        'München',
        'Graz',
        'Salzburg',
        'Bologna'
      ],
      correctIndex: 0,
      durationSec: 20,
      explanation: 'Die sechs Außenstellen sind Innsbruck, Wien, Graz, Salzburg, Bologna und BBB – eine offizielle Außenstelle in München gibt es derzeit nicht.'
    },
    {
      id: 'slide-9-prokopigasse-quiz',
      type: 'quiz',
      title: 'In welcher Außenstelle befindet sich das historische Stammlokal in der Prokopigasse?',
      subtitle: 'Insider-Wissen für Buden-Gänger:innen',
      options: [
        'Wien',
        'Graz',
        'Innsbruck',
        'Salzburg'
      ],
      correctIndex: 1,
      durationSec: 20,
      explanation: 'Das Grazer Stammlokal („Bude“) in der Prokopigasse ist seit Jahrzehnten Treffpunkt der Südtiroler Studierenden in der Steiermark.'
    },
    {
      id: 'slide-10-service-quiz',
      type: 'quiz',
      title: 'Welcher Service sorgt jeden Herbst für Hochbetrieb im Bozner sh.asus-Büro und in den Videocalls?',
      subtitle: 'Kleine Pause gefällig? Hier gibt’s sichere Punkte',
      options: [
        'Ausfüllhilfe & Beratung für die Südtiroler Studienbeihilfe',
        'Verkauf von Skitickets für Südtiroler Skigebiete',
        'Vermittlung von Auslandssemestern in den USA',
        'Beglaubigung von Führerscheinen'
      ],
      correctIndex: 0,
      durationSec: 20,
      explanation: 'Die jährliche Studienbeihilfe-Beratung der Provinz Bozen ist einer der wichtigsten Anlaufpunkte für tausende Südtiroler Studierende.'
    },
    {
      id: 'slide-11-bbb-quiz',
      type: 'quiz',
      title: 'Wofür steht die Abkürzung „BBB“ bei den sh.asus-Außenstellen?',
      subtitle: 'Letzte Quizfrage vor dem Endspurt',
      options: [
        'Bozen – Brixen – Bruneck',
        'Brenner – Bozen – Brescia',
        'Bologna – Bozen – Basel',
        'Beratung – Bildung – Begegnung'
      ],
      correctIndex: 0,
      durationSec: 20,
      explanation: 'Die Sektion BBB betreut seit der Gründung der Freien Universität Bozen die Studierenden an den Südtiroler Standorten Bozen, Brixen und Bruneck.'
    },
    {
      id: 'slide-12-feedback-scale',
      type: 'scale',
      title: 'Wie zufrieden warst du im letzten Jahr mit unseren Bereichen?',
      subtitle: 'Bewerte jeden Bereich von 1 (ausbaufähig) bis 5 (hervorragend)',
      maxScale: 5,
      minLabel: '1 = Ausbaufähig',
      maxLabel: '5 = Hervorragend',
      statements: [
        'Infos & Kommunikation (Instagram, Newsletter, Website)',
        'Beratung (Studienbeihilfe, Wohnen, Studium)',
        'Events, Kultur & Gemeinschaft in den Außenstellen',
        'Hochschulpolitische Vertretung & Sichtbarkeit'
      ]
    },
    {
      id: 'slide-13-wishes-cloud',
      type: 'wordcloud',
      title: 'Wunschkonzert: Welches Event, Thema oder Projekt wünschst du dir nächstes Jahr?',
      subtitle: 'Kurze Schlagworte eingeben – alles wird fürs Protokoll gespeichert',
      maxEntriesPerPlayer: 3,
      placeholder: 'z. B. Sommerfest, Wohnbörse, Podiumsdiskussion …'
    },
    {
      id: 'slide-14-open-feedback',
      type: 'open',
      title: 'Eine konkrete Sache, die wir unbedingt beibehalten oder ändern sollten:',
      subtitle: 'Kurze Karten-Rückmeldung fürs Vorstandsprotokoll',
      placeholder: 'Dein ehrliches Feedback in 1–2 Sätzen …',
      maxLength: 200
    },
    {
      id: 'slide-15-qa',
      type: 'qa',
      title: 'Offenes Q&A & Ideenwand an den neuen Vorstand',
      subtitle: 'Stell anonym oder mit Namen Fragen & vote gute Vorschläge hoch!',
      placeholder: 'Deine Frage, Anregung oder konkretes Feedback an den Vorstand …'
    }
  ];
}

export function createBlankSlides() {
  return [
    {
      id: 'slide-1-welcome-poll',
      type: 'poll',
      title: 'Kurzes Warm-up: Wie ist die Stimmung?',
      subtitle: 'Erste Abstimmung zum Start',
      allowMultiple: false,
      options: ['Super!', 'Ganz gut', 'Noch etwas müde']
    },
    {
      id: 'slide-2-qa',
      type: 'qa',
      title: 'Fragen & Feedback',
      subtitle: 'Reiche deine Gedanken anonym oder mit Namen ein',
      placeholder: 'Deine Frage oder Anmerkung …'
    }
  ];
}
