import React, { useState, useCallback, useRef, useEffect } from 'react';
import { CloudUpload, Layers, ShieldCheck, Box, Infinity, Building2, ChevronDown, Calendar, Stethoscope, Factory, GraduationCap, Home, Landmark, Edit, Check, RotateCcw, Save, LogOut, FolderInput, Settings, UserCircle } from 'lucide-react';
import { ExtractedItem, ProjectFile, FileStatus } from './types';
import ProcessingQueue from './components/ProcessingQueue';
import ResultsTable from './components/ResultsTable';
import DashboardStats from './components/DashboardStats';
import CopilotChat from './components/CopilotChat';
import AiInsightsModal from './components/AiInsightsModal';
import LoginScreen from './components/LoginScreen';
import RegisterScreen from './components/RegisterScreen';
import AdminDashboard from './components/AdminDashboard';
import { processPdfFile, RenderedPage } from './services/pdfService';
import { analyzePdfPage, generateProjectAudit, AuditResult } from './services/geminiService';
import { exportToExcel } from './services/exportService';

const PROJECT_OPTIONS = [
  "EDIFICIO RESIDENCIAL MPD",
  "INDUSTRIAL",
  "HOSPITALAR",
  "INDUSTRIA",
  "DATA CENTER",
  "GALPÃO LOGISTICO",
  "EDIFICIO CORPORATIVO",
  "INSTITUTO EDUCACIONAL",
  "OUTROS"
];

// Helper to limit concurrency
async function asyncPool(poolLimit: number, array: any[], iteratorFn: (item: any) => Promise<any>) {
  const ret = [];
  const executing: Promise<any>[] = [];
  for (const item of array) {
    const p = Promise.resolve().then(() => iteratorFn(item));
    ret.push(p);

    if (poolLimit <= array.length) {
      const e: Promise<any> = p.then(() => executing.splice(executing.indexOf(e), 1));
      executing.push(e);
      if (executing.length >= poolLimit) {
        await Promise.race(executing);
      }
    }
  }
  return Promise.all(ret);
}

type ViewState = 'LOGIN' | 'REGISTER' | 'APP' | 'ADMIN';

function App() {
  const [currentView, setCurrentView] = useState<ViewState>('LOGIN');
  const [currentUser, setCurrentUser] = useState<{ email: string, role: string } | null>(null);

  const [files, setFiles] = useState<ProjectFile[]>([]);
  const [extractedItems, setExtractedItems] = useState<ExtractedItem[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  
  const [projectName, setProjectName] = useState('EDIFICIO RESIDENCIAL MPD'); 
  const [isProjectDropdownOpen, setIsProjectDropdownOpen] = useState(false);
  const [isEditingProjectName, setIsEditingProjectName] = useState(false);
  const projectDropdownRef = useRef<HTMLDivElement>(null);
  const projectNameInputRef = useRef<HTMLInputElement>(null);

  const [projectDate, setProjectDate] = useState(new Date().toISOString().split('T')[0]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const restoreInputRef = useRef<HTMLInputElement>(null);

  const [isAuditOpen, setIsAuditOpen] = useState(false);
  const [auditData, setAuditData] = useState<AuditResult | null>(null);
  const [isAuditing, setIsAuditing] = useState(false);

  const generateId = () => Math.random().toString(36).substring(2, 9);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (projectDropdownRef.current && !projectDropdownRef.current.contains(event.target as Node)) {
        setIsProjectDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    if (isEditingProjectName && projectNameInputRef.current) {
      projectNameInputRef.current.focus();
    }
  }, [isEditingProjectName]);

  const handleLogin = (email: string, role: string) => {
    setCurrentUser({ email, role });
    setCurrentView('APP');
  };

  const handleRegister = (name: string, email: string, role: string) => {
    setCurrentUser({ email, role });
    setCurrentView('APP');
  };

  const handleLogout = () => {
    if (extractedItems.length > 0) {
      if (!window.confirm("Deseja realmente sair? Dados não salvos serão perdidos.")) {
        return;
      }
    }
    setFiles([]);
    setExtractedItems([]);
    setAuditData(null);
    setCurrentUser(null);
    setCurrentView('LOGIN');
  };

  const handleFilesSelected = (event: React.ChangeEvent<HTMLInputElement>) => {
    if (event.target.files && event.target.files.length > 0) {
      const newFiles: ProjectFile[] = Array.from(event.target.files).map((f: File) => ({
        id: generateId(),
        file: f,
        status: FileStatus.IDLE,
        progress: 0,
        pageCount: 0
      }));
      setFiles(prev => [...prev, ...newFiles]);
    }
    if (event.target) {
      event.target.value = '';
    }
  };

  useEffect(() => {
    if (!isProcessing) {
      const nextFile = files.find(f => f.status === FileStatus.IDLE);
      if (nextFile) {
        processSingleFile(nextFile);
      }
    }
  }, [files, isProcessing]);

  const updateFileStatus = (id: string, status: FileStatus, progress: number, error?: string) => {
    setFiles(prev => prev.map(f => 
      f.id === id ? { ...f, status, progress, errorMessage: error } : f
    ));
  };

  const processSingleFile = async (pFile: ProjectFile) => {
    setIsProcessing(true);
    const currentProjectName = projectName;
    
    const pagesToAnalyze: RenderedPage[] = [];
    let pagesProcessedCount = 0;
    let totalPages = 0;
    let itemsFoundInFile = 0;

    try {
      updateFileStatus(pFile.id, FileStatus.READING, 5);
      
      await processPdfFile(
        pFile.file,
        (current, total) => {
          totalPages = total;
          updateFileStatus(pFile.id, FileStatus.READING, Math.round((current / total) * 20)); 
        },
        async (page: RenderedPage) => {
           pagesToAnalyze.push(page);
        }
      );

      updateFileStatus(pFile.id, FileStatus.ANALYZING, 20);
      
      // Reduzido para 1 para evitar erro 429 em chaves com cota limitada
      const MAX_CONCURRENT_REQUESTS = 1; 
      
      let lastError = "";
      await asyncPool(MAX_CONCURRENT_REQUESTS, pagesToAnalyze, async (page) => {
        try {
          const result = await analyzePdfPage(page.imageData, pFile.file.name, page.pageNumber);
          
          if (result && result.length > 0) {
            itemsFoundInFile += result.length;
            const newItems: ExtractedItem[] = result.map((item: any) => ({
              id: generateId(),
              category: item.category || 'Geral',
              description: item.description_pt || item.description || 'Item Desconhecido',
              descriptionEn: item.description_en || '',
              unit: item.unit || 'unid.',
              quantity: typeof item.quantity === 'number' ? item.quantity : parseFloat(item.quantity) || 0,
              manufacturer: item.manufacturer || '',
              sourceFile: pFile.file.name,
              pageNumber: page.pageNumber,
              projectName: currentProjectName, 
              notes: item.notes,
              confidence: item.confidence || 'Medium'
            }));
            setExtractedItems(prev => [...prev, ...newItems]);
          }
        } catch (err: any) {
           console.error(`Erro na análise da página ${page.pageNumber}`, err);
           lastError = err.message || "Erro desconhecido na API";
        } finally {
           pagesProcessedCount++;
           const percent = 20 + Math.round((pagesProcessedCount / totalPages) * 80);
           updateFileStatus(pFile.id, FileStatus.ANALYZING, percent);
        }
      });

      if (itemsFoundInFile === 0) {
        updateFileStatus(pFile.id, FileStatus.ERROR, 100, lastError || "Nenhum item extraído. Verifique o PDF ou tente novamente.");
      } else {
        updateFileStatus(pFile.id, FileStatus.COMPLETED, 100);
      }

    } catch (error) {
      console.error("Falha no processamento do arquivo", error);
      updateFileStatus(pFile.id, FileStatus.ERROR, 0, "Erro ao processar");
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDeleteItem = (id: string) => {
    setExtractedItems(prev => prev.filter(i => i.id !== id));
  };

  const handleUpdateItem = (updated: ExtractedItem) => {
    setExtractedItems(prev => prev.map(i => i.id === updated.id ? updated : i));
  };

  const handleExport = () => {
    if (extractedItems.length === 0) {
      alert("A lista está vazia. Processe um arquivo corretamente antes de exportar.");
      return;
    }
    const safeName = projectName.replace(/[^a-z0-9]/gi, '_').toLowerCase();
    exportToExcel(extractedItems, `Quantitativos_${safeName}.xlsx`, projectName, projectDate);
  };

  const handleGenerateAudit = async () => {
    if (extractedItems.length === 0) {
       alert("Não há itens para auditar.");
       return;
    }
    setIsAuditing(true);
    try {
      const result = await generateProjectAudit(extractedItems);
      setAuditData(result);
    } catch (error) {
      console.error("Audit failed", error);
      alert("Falha na auditoria. O limite de requisições foi atingido. Tente novamente em 1 minuto.");
    } finally {
      setIsAuditing(false);
    }
  };

  const handleResetSession = () => {
    if (window.confirm("Isso limpará todos os arquivos e itens extraídos. Deseja continuar?")) {
      setFiles([]);
      setExtractedItems([]);
      setAuditData(null);
    }
  };

  const handleSaveSession = () => {
    if (extractedItems.length === 0) {
        alert("Não há dados para salvar nesta sessão.");
        return;
    }
    const sessionData = {
        projectName,
        projectDate,
        extractedItems,
        auditData,
        timestamp: new Date().toISOString()
    };
    const blob = new Blob([JSON.stringify(sessionData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `BACKUP_${projectName.replace(/[^a-z0-9]/gi, '_')}_${new Date().toISOString().split('T')[0]}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const restoreSessionFromFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const content = e.target?.result as string;
        const data = JSON.parse(content);

        if (!data.extractedItems || !Array.isArray(data.extractedItems)) {
          throw new Error("Arquivo de backup inválido.");
        }

        if (window.confirm(`Deseja restaurar o backup do projeto "${data.projectName || 'Desconhecido'}" datado de ${data.projectDate}?`)) {
           setProjectName(data.projectName || 'PROJETO RESTAURADO');
           setProjectDate(data.projectDate || new Date().toISOString().split('T')[0]);
           setExtractedItems(data.extractedItems);
           setAuditData(data.auditData || null);
           setFiles([]);
           alert("Sistema restaurado com sucesso!");
           
           if (currentView === 'ADMIN') {
              if(window.confirm("Deseja ir para a tela principal visualizar os dados restaurados?")) {
                  setCurrentView('APP');
              }
           }
        }
      } catch (error) {
        console.error("Erro ao restaurar", error);
        alert("Erro ao processar o arquivo de backup.");
      }
    };
    reader.readAsText(file);
  };

  const handleRestoreSession = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    restoreSessionFromFile(file);
    event.target.value = '';
  };

  const getProjectStyle = (name: string) => {
    const n = name.toUpperCase();
    if (n.includes('HOSPITAL')) return { 
      bg: 'bg-rose-50', text: 'text-rose-600', border: 'border-rose-100', icon: <Stethoscope size={18} className="mr-2" /> 
    };
    if (n.includes('INDUSTRIAL') || n.includes('INDUSTRIA') || n.includes('FABRICA') || n.includes('GALPÃO')) return { 
      bg: 'bg-slate-100', text: 'text-slate-700', border: 'border-slate-200', icon: <Factory size={18} className="mr-2" /> 
    };
    if (n.includes('EDUCACIONAL') || n.includes('ESCOLA')) return { 
      bg: 'bg-blue-50', text: 'text-blue-600', border: 'border-blue-100', icon: <GraduationCap size={18} className="mr-2" /> 
    };
    if (n.includes('CORPORATIVO') || n.includes('OFFICE')) return { 
      bg: 'bg-indigo-50', text: 'text-indigo-600', border: 'border-indigo-100', icon: <Landmark size={18} className="mr-2" /> 
    };
    return { 
      bg: 'bg-engineering-50', text: 'text-engineering-600', border: 'border-engineering-100', icon: <Building2 size={18} className="mr-2" /> 
    };
  };

  if (currentView === 'LOGIN') {
    return (
      <LoginScreen 
        onLogin={handleLogin} 
        onRegisterClick={() => setCurrentView('REGISTER')} 
      />
    );
  }

  if (currentView === 'REGISTER') {
    return (
      <RegisterScreen 
        onRegister={handleRegister} 
        onBackToLogin={() => setCurrentView('LOGIN')} 
      />
    );
  }

  if (currentView === 'ADMIN') {
    return (
      <AdminDashboard 
        onBack={() => setCurrentView('APP')} 
        currentUser={currentUser || {email: 'user', role: 'user'}}
        onSaveSystem={handleSaveSession}
        onRestoreSystem={restoreSessionFromFile}
        onExportExcel={handleExport}
      />
    );
  }

  const currentStyle = getProjectStyle(projectName);

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col font-sans text-slate-900">
      
      <header className="bg-white border-b border-engineering-600 border-b-4 shadow-sm sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-20 flex items-center justify-between">
          <div className="flex items-center space-x-6">
            <div className="flex-shrink-0 flex items-center">
              <div className="h-10 w-auto flex items-center justify-center bg-white">
                 <span className="text-3xl font-black text-slate-800 tracking-tighter" style={{fontFamily: 'Arial, sans-serif'}}>
                   <span className="text-engineering-600">MPD</span>
                 </span>
              </div>
              <div className="h-8 w-px bg-slate-300 mx-4"></div>
              <div>
                <h1 className="text-2xl font-bold text-slate-800 tracking-tight leading-none">Eng Quant</h1>
                <p className="text-xs text-engineering-600 font-bold uppercase tracking-wide mt-1">Inteligência em Engenharia</p>
              </div>
            </div>
          </div>
          
          <div className="flex items-center space-x-4 lg:space-x-6">
             <div className="hidden md:flex items-center gap-4">
                <div className="relative" ref={projectDropdownRef}>
                  {isEditingProjectName ? (
                     <div className="flex items-center">
                       <input 
                          ref={projectNameInputRef}
                          type="text"
                          value={projectName}
                          onChange={(e) => setProjectName(e.target.value.toUpperCase())}
                          onBlur={() => setIsEditingProjectName(false)}
                          onKeyDown={(e) => e.key === 'Enter' && setIsEditingProjectName(false)}
                          className={`px-4 py-2 rounded-l-md border ${currentStyle.bg} ${currentStyle.text} ${currentStyle.border} focus:outline-none focus:ring-2 focus:ring-engineering-500 text-sm font-bold uppercase w-64`}
                       />
                       <button 
                         onClick={() => setIsEditingProjectName(false)}
                         className={`px-3 py-2 rounded-r-md border-l-0 border ${currentStyle.border} bg-white hover:bg-slate-50 text-green-600`}
                       >
                         <Check size={18} />
                       </button>
                     </div>
                  ) : (
                    <div className="flex group">
                      <button 
                        onClick={() => setIsProjectDropdownOpen(!isProjectDropdownOpen)}
                        className={`flex items-center px-4 py-2 rounded-l-md transition-all duration-200 border ${currentStyle.bg} ${currentStyle.text} ${currentStyle.border} hover:shadow-sm font-bold uppercase text-sm tracking-wide max-w-[250px] truncate`}
                      >
                        {currentStyle.icon}
                        <span className="truncate">{projectName}</span>
                        <ChevronDown size={16} className={`ml-3 opacity-60 ${isProjectDropdownOpen ? 'transform rotate-180' : ''} transition-transform flex-shrink-0`} />
                      </button>
                      <button 
                        onClick={() => setIsEditingProjectName(true)}
                        className={`px-2 py-2 rounded-r-md border-l-0 border ${currentStyle.border} bg-white hover:bg-slate-50 text-slate-400 hover:text-engineering-600 transition-colors`}
                        title="Editar Nome do Projeto"
                      >
                        <Edit size={16} />
                      </button>
                    </div>
                  )}

                  {isProjectDropdownOpen && !isEditingProjectName && (
                    <div className="absolute right-0 mt-2 w-72 bg-white rounded-lg shadow-xl border border-slate-100 z-50 animate-in fade-in zoom-in-95 duration-100 overflow-hidden">
                      <div className="px-4 py-2 bg-slate-50 text-xs font-semibold text-slate-400 uppercase tracking-wider border-b border-slate-100">
                        Selecionar Obra / Tipologia
                      </div>
                      <div className="max-h-80 overflow-y-auto">
                        {PROJECT_OPTIONS.map((option) => {
                          const style = getProjectStyle(option);
                          return (
                            <button
                              key={option}
                              onClick={() => {
                                if (option === 'OUTROS') {
                                  setProjectName('');
                                  setIsEditingProjectName(true);
                                } else {
                                  setProjectName(option);
                                }
                                setIsProjectDropdownOpen(false);
                              }}
                              className={`w-full text-left px-4 py-3 text-xs font-bold uppercase hover:bg-slate-50 flex items-center transition-colors ${projectName === option ? 'bg-slate-50 text-slate-900' : 'text-slate-500'}`}
                            >
                              <span className={`mr-3 ${style.text}`}>{style.icon}</span>
                              {option}
                              {projectName === option && <span className="ml-auto w-2 h-2 rounded-full bg-green-500"></span>}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                <div className="h-8 w-px bg-slate-200"></div>

                <div className="relative group">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                      <Calendar size={16} className="text-slate-400 group-hover:text-engineering-600 transition-colors" />
                    </div>
                    <input 
                      type="date"
                      value={projectDate}
                      onChange={(e) => setProjectDate(e.target.value)}
                      className="pl-9 pr-3 py-2 bg-white border border-slate-200 rounded-md text-sm font-bold text-slate-700 w-36 focus:outline-none focus:border-engineering-500 focus:ring-1 focus:ring-engineering-500 transition-all uppercase hover:border-slate-300"
                    />
                </div>
             </div>

             <div className="flex items-center gap-2 border-l border-slate-200 pl-4">
                <button
                   onClick={() => setCurrentView('ADMIN')}
                   className="flex items-center gap-2 px-3 py-2 text-slate-600 hover:text-indigo-600 hover:bg-indigo-50 rounded-md transition-colors font-medium text-sm"
                   title="Configurações Gerais (Admin)"
                >
                   <Settings size={18} />
                </button>

                <button 
                  onClick={() => restoreInputRef.current?.click()}
                  className="flex items-center gap-2 px-3 py-2 text-slate-600 hover:text-engineering-600 hover:bg-slate-50 rounded-md transition-colors font-medium text-sm"
                  title="Restaurar Backup"
                >
                    <FolderInput size={18} />
                </button>
                <input 
                  type="file" 
                  accept=".json" 
                  className="hidden" 
                  ref={restoreInputRef} 
                  onChange={handleRestoreSession}
                />

                <button 
                  onClick={handleSaveSession}
                  className="flex items-center gap-2 px-3 py-2 text-slate-600 hover:text-engineering-600 hover:bg-slate-50 rounded-md transition-colors font-medium text-sm"
                  title="Salvar Backup"
                >
                    <Save size={18} />
                </button>

                <button 
                    onClick={handleResetSession}
                    className="p-2 text-slate-400 hover:text-blue-500 hover:bg-blue-50 rounded-full transition-colors"
                    title="Nova Sessão"
                >
                    <RotateCcw size={18} />
                </button>
                
                <button 
                  onClick={handleLogout}
                  className="flex items-center gap-2 px-3 py-2 text-slate-600 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors font-medium text-sm"
                  title="Sair"
                >
                    <LogOut size={18} />
                </button>
             </div>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 relative">
        <div className="mb-8 bg-white p-6 rounded-lg shadow-sm border border-slate-200 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
              Levantamento de Quantitativos
            </h2>
            <p className="text-slate-500 text-sm mt-1">
              Extração inteligente de alta velocidade para projetos MPD.
            </p>
          </div>
          
          <div className="flex gap-3">
            <button 
              onClick={() => fileInputRef.current?.click()}
              className={`
                flex items-center justify-center px-6 py-2.5 border border-transparent text-sm font-bold uppercase tracking-wide rounded shadow-sm text-white transition-all transform active:scale-95
                ${isProcessing ? 'bg-slate-400 cursor-not-allowed' : 'bg-engineering-600 hover:bg-engineering-700 hover:shadow-md'}
              `}
            >
              <CloudUpload size={18} className="mr-2" />
              {isProcessing ? 'Processando Fila...' : 'Carregar Arquivos'}
            </button>
            <input 
              type="file" 
              multiple 
              accept=".pdf" 
              className="hidden" 
              ref={fileInputRef} 
              onChange={handleFilesSelected}
            />
          </div>
        </div>

        <ProcessingQueue files={files} />
        <DashboardStats items={extractedItems} />

        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-2 text-slate-800 font-bold text-lg">
               <Box size={20} className="text-engineering-600" />
               <span>Lista de Materiais</span>
               <span className="bg-slate-200 text-slate-600 text-xs px-2 py-1 rounded-full ml-2">{extractedItems.length}</span>
            </div>
          </div>
          
          <ResultsTable 
            items={extractedItems} 
            onDeleteItem={handleDeleteItem} 
            onUpdateItem={handleUpdateItem}
            onExport={handleExport}
            onOpenAudit={() => setIsAuditOpen(true)}
          />
        </div>
      </main>

      <footer className="bg-white border-t border-slate-200 mt-auto">
        <div className="max-w-7xl mx-auto px-4 py-6 sm:px-6 lg:px-8 flex flex-col md:flex-row justify-between items-center gap-4">
           <div className="flex items-center gap-2">
             <span className="font-bold text-slate-700">MPD</span>
             <span className="text-slate-300">|</span>
             <p className="text-sm text-slate-500">Eng Quant © 2026</p>
           </div>
           <div className="flex items-center text-xs text-slate-400">
             <UserCircle size={14} className="mr-1" />
             <span className="mr-2">Logado como: {currentUser?.email}</span>
             <Infinity size={14} className="mr-1" />
             <span>Versão Profissional 2.0</span>
           </div>
        </div>
      </footer>

      <CopilotChat items={extractedItems} />
      
      <AiInsightsModal 
        isOpen={isAuditOpen} 
        onClose={() => setIsAuditOpen(false)}
        isLoading={isAuditing}
        data={auditData}
        onGenerate={handleGenerateAudit}
        hasItems={extractedItems.length > 0}
      />
    </div>
  );
}

export default App;