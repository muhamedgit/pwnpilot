import { Navigate, Route, Routes } from 'react-router-dom'
import { Layout } from './components/Layout'
import { ChatScreen } from './routes/ChatScreen'
import { NewEngagement } from './routes/NewEngagement'
import { FindingsScreen } from './routes/FindingsScreen'
import { SettingsScreen } from './routes/SettingsScreen'

export function AppRoutes() {
  return (
    <Routes>
      {/* New engagement is a standalone page without the sidebar shell. */}
      <Route path="/new" element={<NewEngagement />} />
      <Route element={<Layout />}>
        <Route path="/" element={<ChatScreen />} />
        <Route path="/runs/:id" element={<ChatScreen />} />
        <Route path="/runs/:id/findings" element={<FindingsScreen />} />
        <Route path="/settings" element={<SettingsScreen />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}
