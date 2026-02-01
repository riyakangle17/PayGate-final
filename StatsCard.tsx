
import React from 'react';
import { ArrowUpRight, ArrowDownRight, Activity, AlertCircle } from 'lucide-react';

interface StatsCardProps {
  label: string;
  value: string | number;
  subValue?: string;
  icon?: React.ReactNode;
  trend?: 'up' | 'down' | 'neutral';
  color?: 'emerald' | 'blue' | 'red' | 'amber' | 'rose';
  alertCount?: number;
}

export const StatsCard: React.FC<StatsCardProps> = ({ label, value, subValue, icon, trend, color = 'blue', alertCount }) => {
  
  const getTheme = () => {
      switch(color) {
          case 'emerald': return { bgIcon: 'bg-emerald-500/10', textIcon: 'text-emerald-500', border: 'border-emerald-500/20' };
          case 'rose': return { bgIcon: 'bg-rose-500/10', textIcon: 'text-rose-500', border: 'border-rose-500/20' };
          case 'amber': return { bgIcon: 'bg-amber-500/10', textIcon: 'text-amber-500', border: 'border-amber-500/20' };
          default: return { bgIcon: 'bg-blue-500/10', textIcon: 'text-blue-500', border: 'border-blue-500/20' };
      }
  };

  const theme = getTheme();

  return (
    <div className="bg-[#111827] border border-gray-800 rounded-xl p-5 flex flex-col justify-between h-full relative overflow-hidden group">
      {/* Glow effect */}
      <div className={`absolute -right-4 -top-4 w-24 h-24 ${theme.bgIcon} blur-3xl opacity-20 group-hover:opacity-40 transition-opacity`} />
      
      <div className="flex justify-between items-start mb-4 relative z-10">
        <div>
            <h3 className="text-gray-400 text-sm font-medium mb-1">{label}</h3>
            <div className="text-2xl font-bold text-white tracking-tight">{value}</div>
        </div>
        <div className={`w-10 h-10 rounded-lg ${theme.bgIcon} ${theme.textIcon} flex items-center justify-center border ${theme.border}`}>
            {icon || <Activity size={20} />}
        </div>
      </div>
      
      <div className="relative z-10">
        {subValue && (
            <div className="flex items-center gap-2 text-xs">
                {trend && (
                    <span className={`flex items-center font-medium ${trend === 'up' ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {trend === 'up' ? <ArrowUpRight size={14} className="mr-0.5" /> : <ArrowDownRight size={14} className="mr-0.5" />}
                        {trend === 'up' ? '+' : ''}{subValue.split(' ')[0]}
                    </span>
                )}
                <span className="text-gray-500">{trend ? subValue.split(' ').slice(1).join(' ') : subValue}</span>
            </div>
        )}
        {alertCount !== undefined && (
            <div className="text-xs text-rose-400 font-medium flex items-center mt-1">
                <AlertCircle size={12} className="mr-1.5" />
                {alertCount === 0 ? 'System Operational' : `${alertCount} Active Incident${alertCount > 1 ? 's' : ''}`}
            </div>
        )}
      </div>
    </div>
  );
};
