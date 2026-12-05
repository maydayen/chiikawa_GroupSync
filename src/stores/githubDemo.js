/**
 * Clearly labelled Demo Mode sample repository dataset for SyncKita.
 * Only used when live GitHub OAuth / repository credentials are not connected.
 * Never presented as live GitHub repository information.
 */

export function createDemoGithubData() {
  const repository = {
    owner: 'synckita-demo',
    name: 'sustainable-campus-app',
    fullName: 'synckita-demo/sustainable-campus-app',
    visibility: 'private',
    defaultBranch: 'main',
    contributorCount: 4,
    updatedAt: '2026-12-04T16:40:00Z',
    htmlUrl: 'https://github.com/synckita-demo/sustainable-campus-app'
  }

  const contributors = [
    { username: 'you-dev', memberName: 'You', avatarUrl: '', profileUrl: 'https://github.com/you-dev', contributions: 5 },
    { username: 'amelia-t', memberName: 'Amelia', avatarUrl: '', profileUrl: 'https://github.com/amelia-t', contributions: 6 },
    { username: 'marcus-l', memberName: 'Marcus', avatarUrl: '', profileUrl: 'https://github.com/marcus-l', contributions: 4 },
    { username: 'sarah-k', memberName: 'Sarah', avatarUrl: '', profileUrl: 'https://github.com/sarah-k', contributions: 2 }
  ]

  const commits = [
    {
      sha: '9f4a21c8b7e12a34',
      message: 'SK-102: Build executive presentation slide deck export and dashboard layout',
      author: 'You',
      authorUsername: 'you-dev',
      date: '2026-12-04T15:20:00Z',
      filesChanged: 3,
      additions: 142,
      deletions: 18,
      files: ['src/dashboard/home.js', 'src/dashboard/metricsChart.js', 'src/styles/dashboard.css'],
      branch: 'feature/sk-102-presentation-view',
      url: 'https://github.com/synckita-demo/sustainable-campus-app/commit/9f4a21c8b7e12a34'
    },
    {
      sha: '8c31e0a4d2f91120',
      message: 'SK-101: Add student survey CSV parser and campus energy charts',
      author: 'Amelia',
      authorUsername: 'amelia-t',
      date: '2026-12-03T18:10:00Z',
      filesChanged: 3,
      additions: 186,
      deletions: 24,
      files: ['src/auth/login.js', 'src/survey/parser.js', 'src/dashboard/home.js'],
      branch: 'feature/sk-101-survey-analysis',
      url: 'https://github.com/synckita-demo/sustainable-campus-app/commit/8c31e0a4d2f91120'
    },
    {
      sha: '7b19d4f2a6c80011',
      message: 'Fix database connection pooling and user queries',
      author: 'Marcus',
      authorUsername: 'marcus-l',
      date: '2026-12-03T11:45:00Z',
      filesChanged: 2,
      additions: 35,
      deletions: 12,
      files: ['src/database/users.js', 'src/database/pool.js'],
      branch: 'feature/sk-103-recommendations',
      url: 'https://github.com/synckita-demo/sustainable-campus-app/commit/7b19d4f2a6c80011'
    },
    {
      sha: '6a04c9e1f3b25509',
      message: 'SK-104: Document rubric verification criteria and submission notes',
      author: 'Sarah',
      authorUsername: 'sarah-k',
      date: '2026-12-02T14:30:00Z',
      filesChanged: 2,
      additions: 94,
      deletions: 6,
      files: ['docs/RUBRIC-CHECKLIST.md', 'src/dashboard/home.js'],
      branch: 'docs/sk-104-rubric-review',
      url: 'https://github.com/synckita-demo/sustainable-campus-app/commit/6a04c9e1f3b25509'
    },
    {
      sha: '5e88b2a9d1c43302',
      message: 'Implement user authentication endpoints and session guard',
      author: 'Amelia',
      authorUsername: 'amelia-t',
      date: '2026-12-02T09:15:00Z',
      filesChanged: 2,
      additions: 154,
      deletions: 19,
      files: ['src/auth/login.js', 'src/auth/register.js'],
      branch: 'feature/user-auth',
      url: 'https://github.com/synckita-demo/sustainable-campus-app/commit/5e88b2a9d1c43302'
    },
    {
      sha: '4d20f1c7e8a92201',
      message: 'Bootstrap project schema and campus energy seed records',
      author: 'Marcus',
      authorUsername: 'marcus-l',
      date: '2026-11-29T17:05:00Z',
      filesChanged: 2,
      additions: 110,
      deletions: 4,
      files: ['src/database/users.js', 'src/database/energy.js'],
      branch: 'main',
      url: 'https://github.com/synckita-demo/sustainable-campus-app/commit/4d20f1c7e8a92201'
    }
  ]

  const fileChanges = [
    { commitSha: '9f4a21c8b7e12a34', filePath: 'src/dashboard/home.js', changeType: 'modified', additions: 64, deletions: 10, authorUsername: 'you-dev', authorName: 'You', date: '2026-12-04T15:20:00Z' },
    { commitSha: '9f4a21c8b7e12a34', filePath: 'src/dashboard/metricsChart.js', changeType: 'added', additions: 58, deletions: 0, authorUsername: 'you-dev', authorName: 'You', date: '2026-12-04T15:20:00Z' },
    { commitSha: '9f4a21c8b7e12a34', filePath: 'src/styles/dashboard.css', changeType: 'modified', additions: 20, deletions: 8, authorUsername: 'you-dev', authorName: 'You', date: '2026-12-04T15:20:00Z' },

    { commitSha: '8c31e0a4d2f91120', filePath: 'src/auth/login.js', changeType: 'modified', additions: 42, deletions: 8, authorUsername: 'amelia-t', authorName: 'Amelia', date: '2026-12-03T18:10:00Z' },
    { commitSha: '8c31e0a4d2f91120', filePath: 'src/survey/parser.js', changeType: 'added', additions: 112, deletions: 4, authorUsername: 'amelia-t', authorName: 'Amelia', date: '2026-12-03T18:10:00Z' },
    { commitSha: '8c31e0a4d2f91120', filePath: 'src/dashboard/home.js', changeType: 'modified', additions: 32, deletions: 12, authorUsername: 'amelia-t', authorName: 'Amelia', date: '2026-12-03T18:10:00Z' },

    { commitSha: '7b19d4f2a6c80011', filePath: 'src/database/users.js', changeType: 'modified', additions: 21, deletions: 7, authorUsername: 'marcus-l', authorName: 'Marcus', date: '2026-12-03T11:45:00Z' },
    { commitSha: '7b19d4f2a6c80011', filePath: 'src/database/pool.js', changeType: 'modified', additions: 14, deletions: 5, authorUsername: 'marcus-l', authorName: 'Marcus', date: '2026-12-03T11:45:00Z' },

    { commitSha: '6a04c9e1f3b25509', filePath: 'docs/RUBRIC-CHECKLIST.md', changeType: 'added', additions: 76, deletions: 0, authorUsername: 'sarah-k', authorName: 'Sarah', date: '2026-12-02T14:30:00Z' },
    { commitSha: '6a04c9e1f3b25509', filePath: 'src/dashboard/home.js', changeType: 'modified', additions: 18, deletions: 6, authorUsername: 'sarah-k', authorName: 'Sarah', date: '2026-12-02T14:30:00Z' },

    { commitSha: '5e88b2a9d1c43302', filePath: 'src/auth/login.js', changeType: 'added', additions: 82, deletions: 10, authorUsername: 'amelia-t', authorName: 'Amelia', date: '2026-12-02T09:15:00Z' },
    { commitSha: '5e88b2a9d1c43302', filePath: 'src/auth/register.js', changeType: 'added', additions: 72, deletions: 9, authorUsername: 'amelia-t', authorName: 'Amelia', date: '2026-12-02T09:15:00Z' },

    { commitSha: '4d20f1c7e8a92201', filePath: 'src/database/users.js', changeType: 'added', additions: 65, deletions: 2, authorUsername: 'marcus-l', authorName: 'Marcus', date: '2026-11-29T17:05:00Z' },
    { commitSha: '4d20f1c7e8a92201', filePath: 'src/database/energy.js', changeType: 'added', additions: 45, deletions: 2, authorUsername: 'marcus-l', authorName: 'Marcus', date: '2026-11-29T17:05:00Z' }
  ]

  const pullRequests = [
    {
      number: 14,
      title: 'SK-102: Presentation deck charts & dashboard KPI cards',
      description: 'Connects survey charts to the dashboard summary view for SK-102.',
      creator: 'you-dev',
      sourceBranch: 'feature/sk-102-presentation-view',
      targetBranch: 'main',
      createdAt: '2026-12-04T15:30:00Z',
      updatedAt: '2026-12-04T16:40:00Z',
      reviewers: ['sarah-k', 'amelia-t'],
      filesChanged: 3,
      filePaths: ['src/dashboard/home.js', 'src/dashboard/metricsChart.js', 'src/styles/dashboard.css'],
      additions: 142,
      deletions: 18,
      status: 'Under Review',
      url: 'https://github.com/synckita-demo/sustainable-campus-app/pull/14'
    },
    {
      number: 12,
      title: 'SK-101: Implement user authentication & student survey parser',
      description: 'Adds login/register modules and CSV survey parser.',
      creator: 'amelia-t',
      sourceBranch: 'feature/user-auth',
      targetBranch: 'main',
      createdAt: '2026-12-02T10:00:00Z',
      updatedAt: '2026-12-03T19:00:00Z',
      reviewers: ['you-dev', 'sarah-k'],
      filesChanged: 3,
      filePaths: ['src/auth/login.js', 'src/auth/register.js', 'src/survey/parser.js'],
      additions: 228,
      deletions: 27,
      status: 'Merged',
      url: 'https://github.com/synckita-demo/sustainable-campus-app/pull/12'
    },
    {
      number: 13,
      title: 'SK-103: Database connection pooling & sustainability metrics API',
      description: 'Prepares queries for sustainability recommendations.',
      creator: 'marcus-l',
      sourceBranch: 'feature/sk-103-recommendations',
      targetBranch: 'main',
      createdAt: '2026-12-03T12:10:00Z',
      updatedAt: '2026-12-04T10:15:00Z',
      reviewers: ['sarah-k'],
      filesChanged: 2,
      filePaths: ['src/database/users.js', 'src/database/pool.js'],
      additions: 35,
      deletions: 12,
      status: 'Approved',
      url: 'https://github.com/synckita-demo/sustainable-campus-app/pull/13'
    },
    {
      number: 11,
      title: 'SK-104: Add rubric verification checklist',
      description: 'Adds rubric criteria and submission checklist markdown.',
      creator: 'sarah-k',
      sourceBranch: 'docs/sk-104-rubric-review',
      targetBranch: 'main',
      createdAt: '2026-12-02T14:40:00Z',
      updatedAt: '2026-12-02T17:10:00Z',
      reviewers: ['you-dev'],
      filesChanged: 2,
      filePaths: ['docs/RUBRIC-CHECKLIST.md', 'src/dashboard/home.js'],
      additions: 94,
      deletions: 6,
      status: 'Open',
      url: 'https://github.com/synckita-demo/sustainable-campus-app/pull/11'
    }
  ]

  const reviews = [
    {
      id: 'rev-101',
      prNumber: 12,
      reviewer: 'sarah-k',
      state: 'APPROVED',
      commentsCount: 3,
      body: 'Verified auth edge cases and survey parser validation.',
      submittedAt: '2026-12-03T18:45:00Z'
    },
    {
      id: 'rev-102',
      prNumber: 12,
      reviewer: 'you-dev',
      state: 'APPROVED',
      commentsCount: 2,
      body: 'Clean module split, ready to merge.',
      submittedAt: '2026-12-03T18:55:00Z'
    },
    {
      id: 'rev-103',
      prNumber: 13,
      reviewer: 'sarah-k',
      state: 'APPROVED',
      commentsCount: 1,
      body: 'Pool cleanup looks solid.',
      submittedAt: '2026-12-04T10:10:00Z'
    },
    {
      id: 'rev-104',
      prNumber: 14,
      reviewer: 'amelia-t',
      state: 'COMMENTED',
      commentsCount: 2,
      body: 'Suggested adding loading state for large CSV datasets.',
      submittedAt: '2026-12-04T16:35:00Z'
    }
  ]

  return {
    repository,
    contributors,
    commits,
    fileChanges,
    pullRequests,
    reviews,
    syncedAt: '2026-12-04T16:45:00Z'
  }
}

export function createDemoPushWebhookPayload(fullName = 'synckita-demo/sustainable-campus-app') {
  const shortHex = Math.random().toString(16).slice(2, 10)
  const sha = `a1b2c3d4${shortHex}`
  return {
    eventType: 'push',
    deliveryId: `demo-deliv-${Date.now()}`,
    payload: {
      ref: 'refs/heads/feature/sk-103-recommendations',
      repository: { full_name: fullName, default_branch: 'main' },
      sender: { login: 'marcus-l' },
      commits: [
        {
          id: sha,
          message: 'SK-103: Add campus solar & recycling recommendation scorer',
          timestamp: new Date().toISOString(),
          url: `https://github.com/${fullName}/commit/${sha}`,
          author: { name: 'Marcus', username: 'marcus-l' },
          added: ['src/recommendations/scorer.js'],
          modified: ['src/database/energy.js'],
          removed: [],
          additions: 78,
          deletions: 9
        }
      ]
    }
  }
}
