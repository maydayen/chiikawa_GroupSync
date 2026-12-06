import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'
import { handleNodeAnalysisRequest } from './server/ilmu.js'
import { handleNodeGithubRequest } from './server/github.js'
import { handleNodeGdocsRequest } from './server/gdocs.js'

function attachApiEndpoints(middlewares, resolveEnv) {
  middlewares.use('/api/analysis', (req, res) => {
    const env = resolveEnv()
    handleNodeAnalysisRequest(req, res, {
      apiKey: env.ILMU_API_KEY || process.env.ILMU_API_KEY,
      supabaseUrl: env.VITE_SUPABASE_URL || process.env.VITE_SUPABASE_URL,
      supabaseAnonKey:
        env.VITE_SUPABASE_ANON_KEY ||
        env.VITE_SUPABASE_PUBLISHABLE_KEY ||
        env.VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY ||
        process.env.VITE_SUPABASE_ANON_KEY ||
        process.env.VITE_SUPABASE_PUBLISHABLE_KEY
    })
  })
  middlewares.use('/api/github', (req, res) => {
    const env = resolveEnv()
    handleNodeGithubRequest(req, res, {
      clientId: env.GITHUB_CLIENT_ID || process.env.GITHUB_CLIENT_ID,
      clientSecret: env.GITHUB_CLIENT_SECRET || process.env.GITHUB_CLIENT_SECRET,
      webhookSecret: env.GITHUB_WEBHOOK_SECRET || process.env.GITHUB_WEBHOOK_SECRET,
      sessionSecret: env.GITHUB_SESSION_SECRET || process.env.GITHUB_SESSION_SECRET
    })
  })
  middlewares.use('/api/gdocs', (req, res) => {
    const env = resolveEnv()
    handleNodeGdocsRequest(req, res, {
      clientId: env.GOOGLE_CLIENT_ID || process.env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET,
      sessionSecret: env.GOOGLE_SESSION_SECRET || process.env.GOOGLE_SESSION_SECRET
    })
  })
}

function localAnalysisApiPlugin() {
  let modeName = 'development'
  const resolveEnv = () => loadEnv(modeName, process.cwd(), '')

  return {
    name: 'groupsync-local-analysis-api',
    configResolved(config) {
      modeName = config.mode
    },
    configureServer(server) {
      attachApiEndpoints(server.middlewares, resolveEnv)
    },
    configurePreviewServer(server) {
      attachApiEndpoints(server.middlewares, resolveEnv)
    }
  }
}

export default defineConfig({
  plugins: [vue(), localAnalysisApiPlugin()],
  build: {
    target: 'es2020',
    cssCodeSplit: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined
          if (id.includes('@supabase/')) return 'vendor-supabase'
          if (id.includes('lucide-vue-next')) return 'vendor-icons'
          if (id.includes('vue-router') || id.includes('pinia') || id.includes('/vue/') || id.includes('\\vue\\') || id.includes('@vue/')) {
            return 'vendor-vue'
          }
          return 'vendor'
        }
      }
    }
  }
})
