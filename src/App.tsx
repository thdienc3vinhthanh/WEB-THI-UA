/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, { useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Layout } from './components/Layout';
import { AppProvider } from './contexts/AppContext';
import { ActivitiesPage } from './pages/ActivitiesPage';
import { ClassesPage } from './pages/ClassesPage';
import { CleaningPage } from './pages/CleaningPage';
import { DashboardPage } from './pages/DashboardPage';
import { ExcelCenterPage } from './pages/ExcelCenterPage';
import { LessonBookPage } from './pages/LessonBookPage';
import { ReportsPage } from './pages/ReportsPage';
import { SettingsPage } from './pages/SettingsPage';
import { StudentLookupPage } from './pages/StudentLookupPage';
import { StudentsPage } from './pages/StudentsPage';
import { ViolationsPage } from './pages/ViolationsPage';
import { WeeklySummaryPage } from './pages/WeeklySummaryPage';
import { NavSection } from './types';

function AppShell() {
  const [activeNav, setActiveNav] = useState<NavSection>('dashboard');

  const renderPage = () => {
    switch (activeNav) {
      case 'dashboard':
        return <DashboardPage onQuickNavigate={(target) => setActiveNav(target)} />;
      case 'violations':
        return <ViolationsPage />;
      case 'lesson_book':
        return <LessonBookPage />;
      case 'cleaning':
        return <CleaningPage />;
      case 'activities':
        return <ActivitiesPage />;
      case 'weekly_summary':
        return <WeeklySummaryPage />;
      case 'student_lookup':
        return <StudentLookupPage />;
      case 'reports':
        return <ReportsPage />;
      case 'excel':
        return <ExcelCenterPage />;
      case 'students':
        return <StudentsPage />;
      case 'classes':
        return <ClassesPage />;
      case 'settings':
        return <SettingsPage />;
      default:
        return <DashboardPage onQuickNavigate={(target) => setActiveNav(target)} />;
    }
  };

  return (
    <Layout activeNav={activeNav} onNavigate={setActiveNav}>
      {renderPage()}
    </Layout>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppProvider>
        <AppShell />
      </AppProvider>
    </ErrorBoundary>
  );
}
