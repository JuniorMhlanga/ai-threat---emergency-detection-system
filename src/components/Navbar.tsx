import React from 'react';
import { 
  ShieldAlert, 
  Video, 
  AlertTriangle, 
  Activity, 
  FileText, 
  Radio, 
  Bell, 
  Cpu, 
  User as UserIcon,
  Sparkles
} from 'lucide-react';
import { User } from '../types';

interface NavbarProps {
  currentUser: User;
  activeTab: 'dashboard' | 'cameras' | 'incidents' | 'ai_lab' | 'audit_logs';
  visibleTabs: Array<'dashboard' | 'cameras' | 'incidents' | 'ai_lab' | 'audit_logs'>;
  canDispatch: boolean;
  setActiveTab: (tab: 'dashboard' | 'cameras' | 'incidents' | 'ai_lab' | 'audit_logs') => void;
  wsConnected: boolean;
  unacknowledgedCount: number;
  onEmergencyBroadcast: () => void;
  onLogout: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  currentUser,
  activeTab,
  visibleTabs,
  canDispatch,
  setActiveTab,
  wsConnected,
  unacknowledgedCount,
  onEmergencyBroadcast,
  onLogout
}) => {
  const navItems: Array<{ tab: 'dashboard' | 'cameras' | 'incidents' | 'ai_lab' | 'audit_logs'; label: string; icon: React.ReactNode }> = [
    { tab: 'dashboard', label: 'Overview', icon: <Activity className="w-4 h-4" /> },
    { tab: 'cameras', label: 'Live Streams', icon: <Video className="w-4 h-4" /> },
    { tab: 'incidents', label: 'Incident Queue', icon: <AlertTriangle className="w-4 h-4" /> },
    { tab: 'ai_lab', label: 'Review Lab', icon: <Sparkles className="w-4 h-4 text-purple-400" /> },
    { tab: 'audit_logs', label: 'Audit Trail', icon: <FileText className="w-4 h-4" /> },
  ];

  const isVisible = (tab: 'dashboard' | 'cameras' | 'incidents' | 'ai_lab' | 'audit_logs') => visibleTabs.includes(tab);

  return (
    <header className="bg-slate-900 border-b border-slate-800 sticky top-0 z-40 text-slate-100 shadow-md">
      <div className="max-w-full px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16 gap-4">
          
          {/* Logo & System Identity */}
          <div className="flex items-center space-x-3 flex-shrink-0">
            <div className="bg-red-600/20 p-2 rounded-xl border border-red-500/30 flex items-center justify-center text-red-500">
              <ShieldAlert className="w-6 h-6 animate-pulse" />
            </div>
            <div className="hidden sm:block">
              <div className="flex items-center space-x-2">
                <span className="font-bold text-lg tracking-tight bg-gradient-to-r from-white via-slate-200 to-slate-400 bg-clip-text text-transparent">
                  Secure Command Centre
                </span>
                <span className="text-[10px] font-semibold tracking-wider uppercase px-2 py-0.5 rounded-full bg-red-950 text-red-400 border border-red-800/60">
                  SECURITY COMMAND CENTRE
                </span>
              </div>
              <p className="text-xs text-slate-400 hidden lg:block">Security Monitoring & Response Platform</p>
            </div>
          </div>

          {/* Navigation Tabs */}
          <nav aria-label="Primary navigation" className="hidden md:flex items-center space-x-0.5 flex-shrink-0">
            {navItems.filter((item) => isVisible(item.tab)).map((item) => (
              <button
                key={item.tab}
                type="button"
                aria-current={activeTab === item.tab ? 'page' : undefined}
                onClick={() => setActiveTab(item.tab)}
                className={`flex items-center space-x-1.5 px-3 py-2 rounded-lg text-xs md:text-sm font-medium transition-all h-10 whitespace-nowrap ${
                  activeTab === item.tab
                    ? item.tab === 'ai_lab'
                      ? 'bg-purple-950/60 text-purple-300 border border-purple-800/60 shadow-inner'
                      : 'bg-slate-800 text-blue-400 border border-slate-700/80 shadow-inner'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
                } ${item.tab === 'incidents' ? 'relative' : ''}`}
              >
                {item.icon}
                <span className="hidden sm:inline">{item.label}</span>
                {item.tab === 'incidents' && unacknowledgedCount > 0 && (
                  <span className="ml-1 px-1.5 py-0.5 text-xs font-bold bg-red-600 text-white rounded-full animate-bounce">
                    {unacknowledgedCount}
                  </span>
                )}
              </button>
            ))}
          </nav>

          {/* System Connection Status & Emergency Action */}
          <div className="flex items-center justify-end space-x-2 lg:space-x-3 flex-shrink-0">
            {/* WebSocket Status */}
            <div className="hidden lg:flex items-center space-x-2 px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs h-10">
              <span className={`w-2 h-2 rounded-full flex-shrink-0 ${wsConnected ? 'bg-emerald-500 animate-ping' : 'bg-red-500'}`} />
              <span className="text-slate-400 whitespace-nowrap">
                {wsConnected ? 'WebSocket Relay' : 'Relay Offline'}
              </span>
            </div>

            {canDispatch && (
              <button
                type="button"
                onClick={onEmergencyBroadcast}
                className="bg-red-600 hover:bg-red-700 active:scale-95 text-white font-semibold text-xs px-3 py-2 rounded-lg shadow-lg shadow-red-900/30 border border-red-500/50 flex items-center space-x-1.5 transition-all h-10 whitespace-nowrap flex-shrink-0"
              >
                <Radio className="w-4 h-4 animate-spin flex-shrink-0" />
                <span className="hidden sm:inline">Request Police</span>
              </button>
            )}

            {/* User Profile & Logout */}
            <div className="flex items-center space-x-2 h-10 px-2 border-l border-slate-800 flex-shrink-0">
              <div className="w-8 h-8 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center text-slate-300 font-bold text-xs flex-shrink-0">
                {currentUser.username.substring(0, 2).toUpperCase()}
              </div>
              <div className="hidden xl:flex flex-col items-start justify-center">
                <div className="font-semibold text-slate-200 text-xs">{currentUser.username}</div>
                <div className="text-slate-500 text-[10px]">{currentUser.role_name}</div>
              </div>
              <button
                onClick={onLogout}
                className="text-slate-400 hover:text-slate-200 font-medium text-xs px-2 py-1 rounded hover:bg-slate-800/50 transition-all whitespace-nowrap"
              >
                Log out
              </button>
            </div>

          </div>

        </div>
        <nav aria-label="Mobile navigation" className="flex md:hidden -mx-4 px-4 pb-3 gap-1 overflow-x-auto">
          {navItems.filter((item) => isVisible(item.tab)).map((item) => (
            <button
              key={item.tab}
              type="button"
              aria-current={activeTab === item.tab ? 'page' : undefined}
              onClick={() => setActiveTab(item.tab)}
              className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
                activeTab === item.tab
                  ? item.tab === 'ai_lab'
                    ? 'bg-purple-950/60 text-purple-300 border-purple-800/60'
                    : 'bg-slate-800 text-blue-400 border-slate-700/80'
                  : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
              {item.tab === 'incidents' && unacknowledgedCount > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] font-bold bg-red-600 text-white rounded-full">
                  {unacknowledgedCount}
                </span>
              )}
            </button>
          ))}
        </nav>
      </div>
    </header>
  );
};
