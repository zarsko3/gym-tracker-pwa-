import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronLeft, Plus, Minus, Play, Pause, CheckCircle, Clock, Search, X, Camera } from 'lucide-react';
import { doc, setDoc, getDoc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { getExercisesForWorkout, type ExerciseData, PPL_EXERCISES } from '../../services/templates';
import ScreenLayout from '../../components/ScreenLayout';
import { db } from '../../services/firebase';
import { useAuth } from '../../context/AuthContext';

// Custom styles for slider and other elements
const figmaStyles = `
  input[type="range"] {
    -webkit-appearance: none;
    appearance: none;
    height: var(--track-height);
    background: rgba(255, 255, 255, 0.1);
    outline: none;
    border-radius: 9999px;
    position: relative;
    cursor: pointer;
  }
  
  input[type="range"]::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    width: var(--thumb-size);
    height: var(--thumb-size);
    background: linear-gradient(135deg, #ff6b9d 0%, #ffd966 100%);
    border-radius: 50%;
    cursor: pointer;
    box-shadow: 0 3px 8px rgba(255,107,157,0.4), 0 1px 3px rgba(0,0,0,0.1);
    position: relative;
    z-index: 2;
    border: 2px solid white;
    transition: all 0.2s ease;
    margin-top: -7.5px;
  }
  
  input[type="range"]::-webkit-slider-thumb:hover {
    transform: scale(1.1);
    box-shadow: 0 6px 16px rgba(255,107,157,0.5), 0 2px 6px rgba(0,0,0,0.15);
  }
  
  input[type="range"]::-moz-range-track {
    height: var(--track-height);
    background: rgba(255, 255, 255, 0.1);
    border-radius: 9999px;
    border: none;
  }
  
  input[type="range"]::-moz-range-thumb {
    width: var(--thumb-size);
    height: var(--thumb-size);
    background: linear-gradient(135deg, #ff6b9d 0%, #ffd966 100%);
    border-radius: 50%;
    cursor: pointer;
    border: 2px solid white;
    box-shadow: 0 3px 8px rgba(255,107,157,0.4), 0 1px 3px rgba(0,0,0,0.1);
    transition: all 0.2s ease;
  }
  
  input[type="range"]::-moz-range-thumb:hover {
    transform: scale(1.1);
    box-shadow: 0 6px 16px rgba(255,107,157,0.5), 0 2px 6px rgba(0,0,0,0.15);
  }
  
  input[type="range"]:focus {
    outline: none;
  }
  
  input[type="range"]:focus::-webkit-slider-thumb {
    box-shadow: 0 0 0 2px #FFB86C, 0 4px 12px rgba(255,107,157,0.4);
  }
  
  input[type="range"]:focus::-moz-range-thumb {
    box-shadow: 0 0 0 2px #FFB86C, 0 4px 12px rgba(255,107,157,0.4);
  }
  
  .timer-ring {
    transition: stroke-dashoffset 0.3s cubic-bezier(0.4, 0, 0.2, 1);
  }
  
  /* Custom scrollbar for exercise list */
  .exercise-list::-webkit-scrollbar {
    width: 6px;
  }
  
  .exercise-list::-webkit-scrollbar-track {
    background: rgba(0,0,0,0.05);
    border-radius: 3px;
  }
  
  .exercise-list::-webkit-scrollbar-thumb {
    background: linear-gradient(135deg, #ff6b9d 0%, #ffd966 100%);
    border-radius: 3px;
  }
  
  .exercise-list::-webkit-scrollbar-thumb:hover {
    background: linear-gradient(135deg, #ff5a8a 0%, #ffd055 100%);
  }
  
  /* Custom scrollbar for main content */
  main::-webkit-scrollbar {
    width: 4px;
  }
  
  main::-webkit-scrollbar-track {
    background: transparent;
  }
  
  main::-webkit-scrollbar-thumb {
    background: rgba(255, 255, 255, 0.2);
    border-radius: 2px;
  }
  
  main::-webkit-scrollbar-thumb:hover {
    background: rgba(255, 255, 255, 0.3);
  }
`;

type WorkoutType = 'Push' | 'Pull' | 'Legs';

// Inactivity auto-end timeout: 60 minutes in milliseconds
const AUTO_END_TIMEOUT_MS = 60 * 60 * 1000;

interface Set {
  id: string;
  reps: number;
  weight: number;
  completed: boolean;
}

interface Exercise {
  id: string;
  name: string;
  sets: Set[];
  exerciseData: ExerciseData;
  isAdHoc?: boolean;
}

const WorkoutScreen: React.FC = () => {
  const { date } = useParams<{ date: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();

  const workoutTypeParam = searchParams.get('type') || 'Push';
  const workoutType = (workoutTypeParam.charAt(0).toUpperCase() + workoutTypeParam.slice(1).toLowerCase()) as WorkoutType;

  // Timer state
  const REST_PERIOD = 90; // 90 second rest timer
  const [timer, setTimer] = useState(REST_PERIOD);
  const [isTimerActive, setIsTimerActive] = useState(true);
  const timerRef = useRef<number | null>(null);

  // Ghost workout prevention: track saving state and completion
  const [isSaving, setIsSaving] = useState(false);
  const workoutFinishedRef = useRef(false);

  // Exercise data - initialize with PPL data
  const [exercises, setExercises] = useState<Exercise[]>([]);

  // Current exercise state
  const [currentExerciseId, setCurrentExerciseId] = useState('1');
  const currentExercise = exercises.find(ex => ex.id === currentExerciseId) || exercises[0];

  // Loading state
  const [isLoading, setIsLoading] = useState(true);

  // Auto-end workout: track last user interaction
  const lastInteractionRef = useRef<number>(Date.now());
  const autoEndTimerRef = useRef<number | null>(null);
  const [autoEndWarning, setAutoEndWarning] = useState(false);

  // Add exercise modal state
  const [showAddExercise, setShowAddExercise] = useState(false);
  const [exerciseSearchQuery, setExerciseSearchQuery] = useState('');
  const [showSaveToTemplatePrompt, setShowSaveToTemplatePrompt] = useState<string | null>(null);

  // Equipment photo state
  const [exercisePhotos, setExercisePhotos] = useState<Record<string, string>>({});
  const [showPhotoModal, setShowPhotoModal] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Record user interaction for auto-end logic
  const recordInteraction = useCallback(() => {
    lastInteractionRef.current = Date.now();
    setAutoEndWarning(false);
  }, []);

  // Initialize exercises with PPL data
  useEffect(() => {
    const pplExercises = getExercisesForWorkout(workoutType);

    if (pplExercises.length === 0) {
      console.error('No exercises found for workout type:', workoutType);
      setIsLoading(false);
      return;
    }

    const initializedExercises: Exercise[] = pplExercises.map((exerciseData, index) => ({
      id: (index + 1).toString(),
      name: exerciseData.name,
      exerciseData,
      sets: [{
        id: `${index + 1}-1`,
        reps: parseInt(exerciseData.reps.split('-')[0]),
        weight: exerciseData.weight.min,
        completed: false
      }]
    }));

    setExercises(initializedExercises);
    setIsLoading(false);

    // Load saved equipment photos from localStorage
    try {
      const savedPhotos = localStorage.getItem('exercise-photos');
      if (savedPhotos) {
        setExercisePhotos(JSON.parse(savedPhotos));
      }
    } catch {}
  }, [workoutType]);

  // Timer effect
  useEffect(() => {
    if (isTimerActive) {
      timerRef.current = window.setInterval(() => {
        setTimer(prevTimer => {
          if (prevTimer <= 0) {
            setIsTimerActive(false);
            return 0;
          }
          return prevTimer - 1;
        });
      }, 1000);
    } else if (timerRef.current) {
        clearInterval(timerRef.current);
    }

    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
      }
    };
  }, [isTimerActive]);

  // Auto-end workout after 60 minutes of inactivity
  useEffect(() => {
    autoEndTimerRef.current = window.setInterval(() => {
      if (workoutFinishedRef.current) return;

      const elapsed = Date.now() - lastInteractionRef.current;

      // Show warning at 55 minutes
      if (elapsed >= AUTO_END_TIMEOUT_MS - 5 * 60 * 1000 && elapsed < AUTO_END_TIMEOUT_MS) {
        setAutoEndWarning(true);
      }

      // Auto-end at 60 minutes
      if (elapsed >= AUTO_END_TIMEOUT_MS) {
        console.log('Auto-ending workout due to inactivity');
        handleFinishWorkout(true);
      }
    }, 30000); // Check every 30 seconds

    return () => {
      if (autoEndTimerRef.current) {
        clearInterval(autoEndTimerRef.current);
      }
    };
  }, [user, exercises, date, workoutType]);

  // Helper to format timer
  const formatTime = (seconds: number): string => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  const handleBack = () => {
    navigate('/dashboard');
  };

  // Handle finish workout - with ghost prevention guards
  const handleFinishWorkout = async (isAutoEnd = false) => {
    // Guard: prevent double-submission
    if (workoutFinishedRef.current || isSaving) {
      console.warn('Workout already finished or save in progress, ignoring duplicate call');
      return;
    }

    if (!user) {
      console.error('No user logged in');
      return;
    }

    // Lock immediately to prevent any concurrent saves
    workoutFinishedRef.current = true;
    setIsSaving(true);

    const dateStr = date || new Date().toISOString().split('T')[0];

    try {
      // Prepare workout data for database
      const workoutData = {
        date: dateStr,
        workoutType: workoutType.toLowerCase(),
        templateId: 'ppl-default',
        completed: true,
        completedAt: serverTimestamp(),
        autoEnded: isAutoEnd,
        exercises: exercises.map(exercise => ({
          name: exercise.name,
          sets: exercise.sets.map(set => ({
            reps: set.reps,
            weight: set.weight,
            completed: set.completed
          }))
        }))
      };

      // Save to Firebase
      await setDoc(
        doc(db, 'users', user.uid, 'workouts', dateStr),
        workoutData
      );

      // Clean up all local state to prevent ghost entries
      localStorage.removeItem('workout-timer');
      localStorage.removeItem('active-workout-session');

      // Stop all timers
      if (timerRef.current) clearInterval(timerRef.current);
      if (autoEndTimerRef.current) clearInterval(autoEndTimerRef.current);

      console.log('Workout saved successfully' + (isAutoEnd ? ' (auto-ended)' : ''));

      // Navigate to success screen
      navigate(`/workout-success?date=${dateStr}&type=${workoutType}${isAutoEnd ? '&autoEnded=true' : ''}`, { replace: true });
    } catch (error) {
      console.error('Error saving workout:', error);
      // Unlock so user can retry
      workoutFinishedRef.current = false;
      setIsSaving(false);
      alert('Failed to save workout. Please try again.');
    }
  };

  // Handle reps change for a set
  const handleRepsChange = (setId: string, change: number) => {
    recordInteraction();
    setExercises(prevExercises =>
      prevExercises.map(ex => {
        if (ex.id === currentExerciseId) {
          return {
            ...ex,
            sets: ex.sets.map(set => {
              if (set.id === setId) {
                return {
                  ...set,
                  reps: Math.max(1, set.reps + change)
                };
              }
              return set;
            })
          };
        }
        return ex;
      })
    );
  };

  // Handle weight change for a set
  const handleWeightChange = (setId: string, newWeight: number) => {
    recordInteraction();
    setExercises(prevExercises =>
      prevExercises.map(ex => {
        if (ex.id === currentExerciseId) {
          const exerciseData = ex.exerciseData;
          const clampedWeight = Math.max(
            exerciseData.weight.min,
            Math.min(exerciseData.weight.max, newWeight)
          );

          return {
            ...ex,
            sets: ex.sets.map(set => {
              if (set.id === setId) {
                return {
                  ...set,
                  weight: clampedWeight
                };
              }
              return set;
            })
          };
        }
        return ex;
      })
    );
  };

  // Add a new set
  const addSet = () => {
    recordInteraction();
    setExercises(prevExercises =>
      prevExercises.map(ex => {
        if (ex.id === currentExerciseId) {
          const lastSet = ex.sets[ex.sets.length - 1];
          const newSetId = `${ex.id}-${ex.sets.length + 1}`;

          return {
            ...ex,
            sets: [
              ...ex.sets,
              {
                id: newSetId,
                reps: lastSet.reps,
                weight: lastSet.weight,
                completed: false
              }
            ]
          };
        }
        return ex;
      })
    );

    // Reset timer when adding a set
    setTimer(REST_PERIOD);
    setIsTimerActive(true);
  };

  // Add a new ad-hoc exercise during active workout
  const handleAddExercise = (exerciseData: ExerciseData) => {
    recordInteraction();
    const newId = (exercises.length + 1).toString();
    const newExercise: Exercise = {
      id: newId,
      name: exerciseData.name,
      exerciseData,
      isAdHoc: true,
      sets: [{
        id: `${newId}-1`,
        reps: parseInt(exerciseData.reps.split('-')[0]),
        weight: exerciseData.weight.min,
        completed: false
      }]
    };

    setExercises(prev => [...prev, newExercise]);
    setCurrentExerciseId(newId);
    setShowAddExercise(false);
    setExerciseSearchQuery('');

    // Prompt user to save to template
    setShowSaveToTemplatePrompt(exerciseData.name);
  };

  // Save ad-hoc exercise to the workout template
  const handleSaveToTemplate = async (exerciseName: string) => {
    if (!user) return;

    try {
      const templateRef = doc(db, 'users', user.uid, 'customTemplates', 'ppl-default');
      const templateSnap = await getDoc(templateRef);

      const workoutKey = workoutType; // 'Push', 'Pull', or 'Legs'
      let customExercises: string[] = [];

      if (templateSnap.exists()) {
        const data = templateSnap.data();
        customExercises = data.workouts?.[workoutKey] || [];
      }

      if (!customExercises.includes(exerciseName)) {
        customExercises.push(exerciseName);
        await setDoc(templateRef, {
          workouts: { [workoutKey]: customExercises }
        }, { merge: true });
        console.log(`Saved "${exerciseName}" to ${workoutKey} template`);
      }
    } catch (error) {
      console.error('Error saving exercise to template:', error);
    }

    setShowSaveToTemplatePrompt(null);
  };

  // Equipment photo handling
  const handlePhotoCapture = (exerciseName: string) => {
    setShowPhotoModal(exerciseName);
    setTimeout(() => fileInputRef.current?.click(), 100);
  };

  const handlePhotoSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !showPhotoModal) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const dataUrl = event.target?.result as string;
      setExercisePhotos(prev => {
        const updated = { ...prev, [showPhotoModal!]: dataUrl };
        localStorage.setItem('exercise-photos', JSON.stringify(updated));
        return updated;
      });
      setShowPhotoModal(null);
    };
    reader.readAsDataURL(file);
    // Reset file input
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Get all available exercises for the add-exercise search
  const getAvailableExercises = (): ExerciseData[] => {
    const allExercises: ExerciseData[] = [];
    Object.values(PPL_EXERCISES).forEach(exerciseList => {
      exerciseList.forEach(ex => {
        if (!exercises.find(e => e.name === ex.name) && !allExercises.find(a => a.name === ex.name)) {
          allExercises.push(ex);
        }
      });
    });
    return allExercises.filter(ex =>
      ex.name.toLowerCase().includes(exerciseSearchQuery.toLowerCase())
    );
  };

  // Change current exercise
  const changeExercise = (exerciseId: string) => {
    recordInteraction();
    setCurrentExerciseId(exerciseId);
  };

  // Show loading state while exercises are being initialized
  if (isLoading || exercises.length === 0) {
    return (
      <div className="fixed inset-0 w-full h-full bg-[#1B1631] text-white overflow-hidden flex items-center justify-center">
        <div className="text-center">
          <div className="w-12 h-12 border-4 border-white/20 border-t-white rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-white/70">Loading {workoutType} workout...</p>
        </div>
      </div>
    );
  }

  return (
    <>
      <style>{figmaStyles}</style>
      <ScreenLayout>

          {/* Auto-end warning banner */}
          {autoEndWarning && (
            <div className="absolute top-0 left-0 right-0 z-50 px-4 pt-2">
              <div className="rounded-2xl bg-amber-500/90 backdrop-blur-sm px-4 py-3 flex items-center gap-3 shadow-lg">
                <Clock size={20} className="text-white flex-shrink-0" />
                <p className="text-white text-sm font-medium flex-1">
                  No activity detected. Workout will auto-save in 5 minutes.
                </p>
                <button
                  onClick={recordInteraction}
                  className="text-white/90 text-xs font-bold bg-white/20 px-3 py-1 rounded-full"
                >
                  I'm here
                </button>
              </div>
            </div>
          )}

          {/* 1. Header with back button and timer */}
          <header className="flex-shrink-0 grid grid-cols-12 px-6 pt-6 pb-4 items-center z-10">
            <div className="col-span-4">
        <button
          onClick={handleBack}
                className="w-[48px] h-[48px] rounded-2xl flex items-center justify-center bg-white/8 shadow-[inset_0_2px_6px_rgba(255,255,255,.06)] ring-1 ring-white/6"
                aria-label="Go back"
        >
                <ChevronLeft size={24} color="white" />
        </button>
            </div>

            {/* Timer Component */}
            <div className="col-span-4 col-start-9 flex justify-end">
              <div className="relative">
                <div
                  className="w-[92px] h-[92px] rounded-full bg-[radial-gradient(60%_60%_at_30%_25%,#FFB86C,transparent),radial-gradient(70%_70%_at_70%_80%,#FF7CA4,transparent)] shadow-[0_8px_24px_rgba(0,0,0,.35)] ring-1 ring-white/12 flex items-center justify-center"
                >
                  <div className="absolute inset-2 rounded-full bg-white/5 backdrop-blur-[2px] flex items-center justify-center">
                    <span className="text-white/90 text-[18px] font-semibold">
                      {formatTime(timer)}
                    </span>
                  </div>
          </div>
        </div>
      </div>
          </header>

          {/* 2. Main Content Area - Scrollable */}
          <main className="flex-1 px-6 pb-[320px] overflow-y-auto">
      {/* Exercise Title with Photo Button */}
            <div className="text-center mb-4">
              <h1
                className="text-[18px] leading-tight font-extrabold tracking-[-0.2px] text-white"
              >
          {currentExercise.name}
        </h1>
              {/* Equipment photo thumbnail */}
              {exercisePhotos[currentExercise.name] && (
                <div className="mt-2 flex justify-center">
                  <img
                    src={exercisePhotos[currentExercise.name]}
                    alt={`${currentExercise.name} setup`}
                    className="w-16 h-16 rounded-xl object-cover ring-2 ring-white/20 cursor-pointer"
                    onClick={() => setShowPhotoModal(currentExercise.name)}
                  />
                </div>
              )}
              <button
                onClick={() => handlePhotoCapture(currentExercise.name)}
                className="mt-2 inline-flex items-center gap-1 text-white/50 text-[11px] hover:text-white/80 transition-colors"
              >
                <Camera size={12} />
                {exercisePhotos[currentExercise.name] ? 'Update photo' : 'Add setup photo'}
              </button>
            </div>

            {/* Sets Section */}
            <div className="space-y-2.5">
              {currentExercise.sets.map((set, index) => (
                <div key={set.id} className="rounded-2xl bg-white/10 ring-1 ring-white/10 px-4 py-3.5">
                  {/* Set Header */}
                  <div className="flex items-center justify-between mb-2.5">
                    <span className="text-white/70 text-[13px] font-medium">
                      Set {index + 1}
                    </span>
                  </div>

                  {/* Reps and Weight Row */}
                  <div className="flex items-center gap-3">
                    {/* Reps Control */}
                    <div className="h-12 px-3 rounded-xl bg-white/8 ring-1 ring-white/8 flex items-center gap-3">
                      <button
                        onClick={() => handleRepsChange(set.id, -1)}
                        className="text-white/90 text-lg w-6 h-6 flex items-center justify-center"
                        aria-label="Decrease reps"
                      >
                        −
                      </button>

                      <div className="flex items-baseline gap-1 min-w-[48px] justify-center">
                        <span className="text-white font-semibold text-base">{set.reps}</span>
                        <span className="text-white/60 text-xs">reps</span>
                      </div>

                      <button
                        onClick={() => handleRepsChange(set.id, 1)}
                        className="text-white/90 text-lg w-6 h-6 flex items-center justify-center"
                        aria-label="Increase reps"
                      >
                        +
                      </button>
      </div>

                    {/* Weight Display */}
                    <div className="flex-1 flex items-baseline justify-end gap-1.5 font-mono">
                      <span className="text-white text-xl font-bold">{set.weight}</span>
                      <span className="text-white/70 text-sm font-medium">kg</span>
          </div>
        </div>

                  {/* Weight Slider */}
                  <div className="mt-3 px-0.5">
              <input
                type="range"
                      min={currentExercise.exerciseData.weight.min}
                      max={currentExercise.exerciseData.weight.max}
                      step={currentExercise.exerciseData.weight.increment}
                      value={set.weight}
                      onChange={(e) => handleWeightChange(set.id, parseFloat(e.target.value))}
                      className="w-full h-5 appearance-none bg-white/10 rounded-full focus:outline-none focus:ring-2 focus:ring-[#FFB86C]"
                style={{
                        ['--track-height' as any]: '5px',
                        ['--thumb-size' as any]: '20px',
                      }}
                      aria-label="Weight slider"
                    />
                    <div className="flex justify-between mt-1 text-[9px] text-white/30 font-mono">
                      <span>{currentExercise.exerciseData.weight.min}</span>
                      <span>{Math.round((currentExercise.exerciseData.weight.min + currentExercise.exerciseData.weight.max) / 4)}</span>
                      <span>{Math.round((currentExercise.exerciseData.weight.min + currentExercise.exerciseData.weight.max) / 2)}</span>
                      <span>{Math.round(3 * (currentExercise.exerciseData.weight.min + currentExercise.exerciseData.weight.max) / 4)}</span>
                      <span>{currentExercise.exerciseData.weight.max}</span>
              </div>
            </div>
          </div>
              ))}
      </div>

            {/* Add Set Button */}
            <div className="flex justify-center gap-3 mt-4">
        <button
          onClick={addSet}
                className="flex items-center justify-center px-4 py-2 rounded-full bg-white text-[var(--color-primary)] font-medium transition-all hover:scale-105 hover:translate-y-[-2px] shadow-[0_4px_10px_rgba(0,0,0,0.25)]"
                aria-label="Add set"
        >
                <Plus size={16} className="mr-4" />
                <span>Add Set</span>
        </button>
              <button
                onClick={() => { recordInteraction(); setShowAddExercise(true); }}
                className="flex items-center justify-center px-4 py-2 rounded-full bg-white/15 text-white font-medium transition-all hover:scale-105 hover:bg-white/25 ring-1 ring-white/20"
                aria-label="Add exercise"
              >
                <Plus size={16} className="mr-2" />
                <span>Add Exercise</span>
              </button>
      </div>

            {/* Finish Workout Button */}
            <div className="flex justify-center mt-6">
        <button
                onClick={() => handleFinishWorkout(false)}
                disabled={isSaving}
                className={`flex items-center justify-center gap-2 px-8 py-3 rounded-full font-bold text-base transition-all shadow-[0_6px_16px_rgba(0,0,0,0.25)] ${
                  isSaving
                    ? 'bg-gray-400 text-gray-600 cursor-not-allowed'
                    : 'bg-gradient-to-r from-[#E8D5FF] to-[#D4C5F9] text-[#2B2440] hover:scale-105 hover:shadow-[0_8px_24px_rgba(232,213,255,0.4)]'
                }`}
                aria-label="Finish workout"
        >
                <CheckCircle size={20} className="flex-shrink-0" />
                <span>{isSaving ? 'Saving...' : 'Finish Workout'}</span>
        </button>
      </div>
          </main>

          {/* 3. Bottom Sheet with Exercise List */}
          <div className="absolute bottom-0 left-0 right-0 h-[287px] rounded-t-[27px] bg-white ring-1 ring-black/5 shadow-[0_18px_44px_rgba(0,0,0,0.32)] overflow-hidden z-20 mx-auto max-w-[390px]">
            <div className="h-full flex flex-col">
              <div className="flex-shrink-0 px-6 pt-5 pb-3 flex justify-between items-center">
                <h3 className="text-[#2A2E34]/60 text-[13px] font-medium">Exercise List</h3>
                <span className="text-[#2A2E34]/60 text-[13px]">
                  {exercises.findIndex(ex => ex.id === currentExerciseId) + 1} of {exercises.length}
                </span>
      </div>

              <div className="flex-1 overflow-y-auto exercise-list px-6 pb-4">
                <div className="space-y-2">
                  {exercises.map(exercise => (
                    <div
                      key={exercise.id}
                      onClick={() => changeExercise(exercise.id)}
                      className={`
                        h-[52px] flex items-center justify-between px-4 cursor-pointer transition-all
                        ${exercise.id === currentExerciseId
                          ? 'rounded-2xl bg-[linear-gradient(90deg,#FF7CA4_0%,#FFB86C_100%)] text-[#1C1B2A] font-semibold shadow-[0_8px_18px_rgba(0,0,0,.18)]'
                          : 'rounded-xl bg-[#F4F5F7] text-[#1F2937] shadow-[inset_0_1px_0_rgba(255,255,255,.6)]'
                        }
                      `}
                    >
                      <div className="flex items-center gap-2">
                        {exercisePhotos[exercise.name] && (
                          <img src={exercisePhotos[exercise.name]} alt="" className="w-7 h-7 rounded-lg object-cover" />
                        )}
                        <span className="text-[14px]">{exercise.name}</span>
                        {exercise.isAdHoc && (
                          <span className={`text-[9px] px-1.5 py-0.5 rounded-full ${
                            exercise.id === currentExerciseId ? 'bg-white/20 text-white' : 'bg-blue-100 text-blue-600'
                          }`}>NEW</span>
                        )}
                      </div>
                      <div className={`w-6 h-6 rounded-full flex items-center justify-center ${
                        exercise.id === currentExerciseId
                          ? 'bg-white/20'
                          : 'bg-white/50'
                      }`}>
                        <div className={`w-2.5 h-2.5 rounded-full ${
                          exercise.id === currentExerciseId
                            ? 'bg-[#FFC34D]'
                            : 'bg-[#D1D5DB]'
                        }`}></div>
                      </div>
                    </div>
                  ))}
                </div>
            </div>
            </div>
          </div>

          {/* 4. Pause Button */}
          <div className="absolute left-1/2 -translate-x-1/2 bottom-[251px] z-30">
            <button
              onClick={() => { recordInteraction(); setIsTimerActive(!isTimerActive); }}
              className="w-[72px] h-[72px] rounded-full bg-[#F4F0B0] flex items-center justify-center shadow-[0_12px_24px_rgba(0,0,0,0.25)] transition-transform hover:scale-105"
              aria-label={isTimerActive ? "Pause workout" : "Resume workout"}
            >
              {isTimerActive ? (
                <div className="flex">
                  <div className="w-[5px] h-[39px] bg-black rounded-lg mx-[5px]"></div>
                  <div className="w-[5px] h-[39px] bg-black rounded-lg mx-[5px]"></div>
                </div>
              ) : (
                <Play size={24} color="black" />
              )}
            </button>
          </div>

          {/* Hidden file input for equipment photos */}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={handlePhotoSelected}
          />

          {/* Add Exercise Modal */}
          {showAddExercise && (
            <div className="fixed inset-0 z-50 flex items-end justify-center">
              <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setShowAddExercise(false)} />
              <div className="relative w-full max-w-[390px] bg-[#2B2440] rounded-t-3xl p-6 max-h-[70vh] flex flex-col">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-white text-lg font-bold">Add Exercise</h3>
                  <button onClick={() => setShowAddExercise(false)} className="text-white/60 hover:text-white">
                    <X size={20} />
                  </button>
                </div>
                <div className="relative mb-4">
                  <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-white/40" />
                  <input
                    type="text"
                    value={exerciseSearchQuery}
                    onChange={(e) => setExerciseSearchQuery(e.target.value)}
                    placeholder="Search exercises..."
                    className="w-full pl-9 pr-4 py-2.5 rounded-xl bg-white/10 text-white text-sm placeholder-white/40 ring-1 ring-white/10 focus:outline-none focus:ring-white/30"
                  />
                </div>
                <div className="flex-1 overflow-y-auto space-y-2">
                  {getAvailableExercises().map(ex => (
                    <button
                      key={ex.name}
                      onClick={() => handleAddExercise(ex)}
                      className="w-full text-left px-4 py-3 rounded-xl bg-white/8 hover:bg-white/15 transition-colors"
                    >
                      <p className="text-white text-sm font-medium">{ex.name}</p>
                      <p className="text-white/50 text-xs mt-0.5">{ex.category} · {ex.reps} reps · {ex.muscleGroups.join(', ')}</p>
                    </button>
                  ))}
                  {getAvailableExercises().length === 0 && (
                    <p className="text-white/50 text-sm text-center py-8">No matching exercises found</p>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Save to Template Prompt */}
          {showSaveToTemplatePrompt && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
              <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setShowSaveToTemplatePrompt(null)} />
              <div className="relative bg-[#2B2440] rounded-3xl p-6 max-w-sm w-full border border-white/20">
                <h3 className="text-white text-lg font-bold mb-2">Save to Template?</h3>
                <p className="text-white/70 text-sm mb-5">
                  Add "{showSaveToTemplatePrompt}" to your {workoutType} routine so it appears automatically next time?
                </p>
                <div className="flex gap-3">
                  <button
                    onClick={() => setShowSaveToTemplatePrompt(null)}
                    className="flex-1 px-4 py-2.5 rounded-xl bg-white/10 text-white font-semibold hover:bg-white/20 transition-colors"
                  >
                    Just This Time
                  </button>
                  <button
                    onClick={() => handleSaveToTemplate(showSaveToTemplatePrompt)}
                    className="flex-1 px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#E8D5FF] to-[#D4C5F9] text-[#2B2440] font-semibold hover:shadow-lg transition-all"
                  >
                    Save to Template
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Equipment Photo Viewer Modal */}
          {showPhotoModal && exercisePhotos[showPhotoModal] && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
              <div className="absolute inset-0 bg-black/80" onClick={() => setShowPhotoModal(null)} />
              <div className="relative max-w-sm w-full">
                <img
                  src={exercisePhotos[showPhotoModal]}
                  alt={`${showPhotoModal} setup`}
                  className="w-full rounded-2xl shadow-2xl"
                />
                <div className="absolute top-3 right-3 flex gap-2">
                  <button
                    onClick={() => handlePhotoCapture(showPhotoModal)}
                    className="w-10 h-10 rounded-full bg-white/20 backdrop-blur flex items-center justify-center text-white"
                  >
                    <Camera size={18} />
                  </button>
                  <button
                    onClick={() => setShowPhotoModal(null)}
                    className="w-10 h-10 rounded-full bg-white/20 backdrop-blur flex items-center justify-center text-white"
                  >
                    <X size={18} />
                  </button>
                </div>
                <p className="text-white/80 text-center mt-3 text-sm font-medium">{showPhotoModal}</p>
              </div>
            </div>
          )}
      </ScreenLayout>
    </>
  );
};

export default WorkoutScreen;