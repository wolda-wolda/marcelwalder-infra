// General-purpose demo slides covering all 8 interactive question types

export function createDefaultSlides() {
  return [
    {
      id: 'slide-1-warmup-poll',
      type: 'poll',
      title: 'Wie bist du heute dabei?',
      subtitle: 'Kurze Aufwärm-Umfrage zum Start',
      allowMultiple: false,
      options: [
        'Vor Ort im Raum',
        'Online zugeschaltet',
        'Erstmal neugierig schauen'
      ]
    },
    {
      id: 'slide-2-wordcloud',
      type: 'wordcloud',
      title: 'Welches Wort beschreibt deine Erwartung an heute?',
      subtitle: 'Bis zu 2 kurze Begriffe pro Person',
      maxEntriesPerPlayer: 2,
      placeholder: 'z. B. Austausch, Praxis, Inspiration …'
    },
    {
      id: 'slide-3-quiz',
      type: 'quiz',
      title: 'Wie viele Punkte gibt es bei einer schnellen richtigen Quiz-Antwort maximal?',
      subtitle: 'Wissens- & Speed-Quiz – Schnelligkeit bringt Bonuspunkte',
      durationSec: 25,
      options: [
        '1.000 Punkte (inkl. Speed-Bonus)',
        '500 Punkte fix',
        '100 Punkte',
        '2.500 Punkte'
      ],
      correctIndex: 0,
      explanation: 'Richtige Antworten bringen 500 Basispunkte plus bis zu 500 Speed-Bonus-Punkte – je schneller, desto mehr Punkte.'
    },
    {
      id: 'slide-4-estimate',
      type: 'estimate',
      title: 'Wie viele Stunden verbringen Menschen im Schnitt pro Woche online?',
      subtitle: 'Schätzfrage: Je näher am Zielwert, desto mehr Punkte',
      min: 0,
      max: 80,
      step: 1,
      unit: 'Stunden',
      correctValue: 35,
      durationSec: 25,
      explanation: 'Je nach Region liegt der Durchschnitt meist rund um 35 Stunden pro Woche.'
    },
    {
      id: 'slide-5-ranking',
      type: 'ranking',
      title: 'Was ist dir bei interaktiven Sessions am wichtigsten?',
      subtitle: 'Wähle bis zu 3 Favoriten in deiner Wunsch-Reihenfolge',
      maxSelect: 3,
      items: [
        'Kurze, knackige Impulse',
        'Offene Diskussion & Q&A',
        'Praxisnahe Beispiele',
        'Spielerische Quiz-Runden',
        'Vernetzung & Austausch'
      ]
    },
    {
      id: 'slide-6-scale',
      type: 'scale',
      title: 'Kurzes Stimmungsbild zur Session',
      subtitle: 'Bewerte jede Aussage von 1 bis 5',
      maxScale: 5,
      minLabel: 'Trifft gar nicht zu',
      maxLabel: 'Trifft voll zu',
      statements: [
        'Das Tempo passt gut',
        'Die Inhalte sind relevant',
        'Ich nehme konkrete Ideen mit',
        'Die Interaktion macht Spaß'
      ]
    },
    {
      id: 'slide-7-open',
      type: 'open',
      title: 'Ein Thema oder Wunsch, den wir heute unbedingt mitnehmen sollten:',
      subtitle: 'Kurze Karten-Rückmeldung für die Auswertung',
      placeholder: 'Dein Gedanke in 1–2 Sätzen …',
      maxLength: 200
    },
    {
      id: 'slide-8-qa',
      type: 'qa',
      title: 'Offenes Q&A & Ideenwand',
      subtitle: 'Stelle anonym oder mit Namen Fragen und unterstütze gute Beiträge per Upvote',
      placeholder: 'Deine Frage, Idee oder Rückmeldung …'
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
      options: ['Super', 'Ganz gut', 'Noch etwas müde']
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
