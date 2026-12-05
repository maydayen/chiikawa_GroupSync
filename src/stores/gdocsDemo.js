/**
 * Clearly labelled Demo Mode Google Docs dataset.
 * Never presented as live Google Docs activity.
 */
export function createDemoGdocsData() {
  const documents = [
    {
      documentId: 'demo-doc-final-report',
      title: 'Final Project Report',
      url: 'https://docs.google.com/document/d/demo-doc-final-report/edit',
      ownerName: 'You',
      ownerEmail: 'you@student.utm.my',
      modifiedAt: '2026-12-05T10:30:00Z',
      collaborators: [
        { name: 'You', email: 'you@student.utm.my', role: 'owner' },
        { name: 'Amelia', email: 'amelia@student.utm.my', role: 'writer' },
        { name: 'Marcus', email: 'marcus@student.utm.my', role: 'writer' },
        { name: 'Sarah', email: 'sarah@student.utm.my', role: 'writer' }
      ],
      contentText: [
        '# Introduction',
        'Sustainable Campus explores practical ways to reduce university building energy usage.',
        '# Literature Review',
        'Previous campus sustainability studies highlight smart metering and student engagement.',
        '# Methodology',
        'We surveyed 120 students and audited three campus blocks over two weeks.',
        '# Results and Discussion',
        'Survey responses indicate 74% support for automated classroom lighting.'
      ].join('\n')
    },
    {
      documentId: 'demo-doc-lit-review',
      title: 'Literature Review',
      url: 'https://docs.google.com/document/d/demo-doc-lit-review/edit',
      ownerName: 'Amelia',
      ownerEmail: 'amelia@student.utm.my',
      modifiedAt: '2026-12-04T16:15:00Z',
      collaborators: [
        { name: 'Amelia', email: 'amelia@student.utm.my', role: 'owner' },
        { name: 'Sarah', email: 'sarah@student.utm.my', role: 'writer' }
      ],
      contentText: [
        '# Literature Review',
        'Peer-reviewed studies from 2022-2026 show IoT occupancy sensors cut idle HVAC load by 22%.',
        '# References',
        '1. Tan et al. (2025) Smart Campus Energy Systems.'
      ].join('\n')
    }
  ]

  const revisions = [
    {
      revisionId: 'rev-504',
      documentId: 'demo-doc-final-report',
      documentTitle: 'Final Project Report',
      editorName: 'You',
      editorEmail: 'you@student.utm.my',
      modifiedAt: '2026-12-05T10:30:00Z',
      sectionName: 'Introduction',
      changeType: 'modified',
      summary: 'Refined problem framing and campus energy baseline in Introduction.',
      changes: [
        {
          type: 'modified',
          sectionName: 'Introduction',
          previousContent: 'Sustainable Campus looks at university energy usage.',
          updatedContent: 'Sustainable Campus explores practical ways to reduce university building energy usage.'
        }
      ]
    },
    {
      revisionId: 'rev-503',
      documentId: 'demo-doc-final-report',
      documentTitle: 'Final Project Report',
      editorName: 'Marcus',
      editorEmail: 'marcus@student.utm.my',
      modifiedAt: '2026-12-05T09:45:00Z',
      sectionName: 'Methodology',
      changeType: 'added',
      summary: 'Added student survey sample size and block audit details.',
      changes: [
        {
          type: 'added',
          sectionName: 'Methodology',
          previousContent: '',
          updatedContent: 'We surveyed 120 students and audited three campus blocks over two weeks.'
        }
      ]
    },
    {
      revisionId: 'rev-502',
      documentId: 'demo-doc-lit-review',
      documentTitle: 'Literature Review',
      editorName: 'Amelia',
      editorEmail: 'amelia@student.utm.my',
      modifiedAt: '2026-12-04T16:15:00Z',
      sectionName: 'Literature Review',
      changeType: 'added',
      summary: 'Added 2022-2026 occupancy sensor benchmarks and references.',
      changes: [
        {
          type: 'added',
          sectionName: 'Literature Review',
          previousContent: '',
          updatedContent: 'Peer-reviewed studies from 2022-2026 show IoT occupancy sensors cut idle HVAC load by 22%.'
        }
      ]
    },
    {
      revisionId: 'rev-501',
      documentId: 'demo-doc-final-report',
      documentTitle: 'Final Project Report',
      editorName: 'Sarah',
      editorEmail: 'sarah@student.utm.my',
      modifiedAt: '2026-12-03T14:20:00Z',
      sectionName: 'Results and Discussion',
      changeType: 'deleted',
      summary: 'Removed outdated draft placeholder in Results and Discussion.',
      changes: [
        {
          type: 'deleted',
          sectionName: 'Results and Discussion',
          previousContent: '[TODO: Insert preliminary survey chart]',
          updatedContent: ''
        }
      ]
    }
  ]

  return { documents, revisions, syncedAt: '2026-12-05T10:30:00Z' }
}
