import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { clearAttempts, getAttempts, saveAttempt } from './attemptStore.js';

const LETTERS = ['A', 'B', 'C', 'D'];
const DIFFICULTIES = ['Easy', 'Medium', 'Hard'];
const SECTION_SECONDS_PER_QUESTION = {
  math: 95,
  'reading-writing': 71,
};
const ALL_DOMAINS = 'All domains';

function formatTime(seconds) {
  const safe = Math.max(0, seconds);
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`;
}

function shuffle(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function normalizeAnswer(value) {
  return String(value ?? '').trim().replace(/\s+/g, '').replace(/,/g, '').replace(/^\+/, '');
}

function numberValue(value) {
  const normalized = normalizeAnswer(value);
  if (/^-?\d*\.?\d+$/.test(normalized)) return Number(normalized);
  const fraction = normalized.match(/^(-?\d+)\/(-?\d+)$/);
  return fraction && Number(fraction[2]) !== 0
    ? Number(fraction[1]) / Number(fraction[2])
    : null;
}

function isCorrect(question, answer) {
  if (answer === null || answer === undefined || answer === '') return false;
  if (question.type === 'fr') {
    const submitted = numberValue(answer);
    return (question.answers || []).some((accepted) => {
      const expected = numberValue(accepted);
      return normalizeAnswer(accepted) === normalizeAnswer(answer)
        || (submitted !== null && expected !== null && Math.abs(submitted - expected) < 1e-9);
    });
  }
  return answer === question.answer;
}

function QuestionText({ text = '' }) {
  const parts = text.split(/(\[\[u\]\]|\[\[\/u\]\]|_{3,})/g);
  let underlined = false;
  return (
    <>
      {parts.map((part, index) => {
        if (part === '[[u]]') {
          underlined = true;
          return null;
        }
        if (part === '[[/u]]') {
          underlined = false;
          return null;
        }
        if (/^_{3,}$/.test(part)) return <span className="blank" key={index} />;
        return underlined ? <u key={index}>{part}</u> : part;
      })}
    </>
  );
}

function QuestionImage({ src, alt, className = '' }) {
  if (!src) return null;
  return <img className={`question-image ${className}`} src={src} alt={alt} />;
}

function makeModule(questions, name, section) {
  return {
    name,
    questions,
    answers: Array(questions.length).fill(null),
    flags: Array(questions.length).fill(false),
    eliminated: questions.map(() => []),
    seconds: questions.length * SECTION_SECONDS_PER_QUESTION[section],
  };
}

function sampleAdaptive(pool, count, distribution, usedIds, requiredDomains = []) {
  const portions = distribution.map((share) => Math.floor(count * share));
  let remainder = count - portions.reduce((sum, item) => sum + item, 0);
  const remainderOrder = [1, 0, 2];
  let position = 0;
  while (remainder > 0) {
    portions[remainderOrder[position]] += 1;
    remainder -= 1;
    position = (position + 1) % remainderOrder.length;
  }
  const result = [];
  requiredDomains.forEach((domain) => {
    if (result.length >= count) return;
    const question = shuffle(pool.filter(
      (item) => item.domain === domain && !usedIds.has(item.id),
    ))[0];
    if (question) {
      usedIds.add(question.id);
      result.push(question);
    }
  });
  let remainingCount = count - result.length;
  DIFFICULTIES.forEach((difficulty, index) => {
    if (remainingCount === 0) return;
    const alreadyChosen = result.filter((question) => question.difficulty === difficulty).length;
    const candidates = shuffle(pool.filter(
      (question) => question.difficulty === difficulty && !usedIds.has(question.id),
    ));
    const target = Math.min(remainingCount, Math.max(0, portions[index] - alreadyChosen));
    const chosen = candidates.slice(0, target);
    chosen.forEach((question) => usedIds.add(question.id));
    result.push(...chosen);
    remainingCount -= chosen.length;
  });
  const shortfall = count - result.length;
  if (shortfall > 0) {
    const remaining = shuffle(pool.filter((question) => !usedIds.has(question.id))).slice(0, shortfall);
    remaining.forEach((question) => usedIds.add(question.id));
    result.push(...remaining);
  }
  return shuffle(result);
}

function countCorrect(module) {
  return module.questions.reduce(
    (total, question, index) => total + (isCorrect(question, module.answers[index]) ? 1 : 0),
    0,
  );
}

function getAttemptStats(attempt) {
  const stats = attempt.modules.reduce((total, module) => ({
    correct: total.correct + countCorrect(module),
    total: total.total + module.questions.length,
    answered: total.answered + module.answers.filter((answer) => answer !== null && answer !== '').length,
  }), { correct: 0, total: 0, answered: 0 });
  return {
    ...stats,
    accuracy: stats.total ? Math.round((stats.correct / stats.total) * 100) : 0,
  };
}

function getDifficultyStats(items) {
  return DIFFICULTIES.map((difficulty) => {
    const matching = items.filter(
      (item) => String(item.question.difficulty || '').toLowerCase() === difficulty.toLowerCase(),
    );
    const correct = matching.filter((item) => item.correct).length;
    return {
      difficulty,
      correct,
      total: matching.length,
      accuracy: matching.length ? Math.round((correct / matching.length) * 100) : 0,
    };
  });
}

function createAttemptRecord(quiz, seconds) {
  return {
    id: quiz.id,
    completedAt: new Date().toISOString(),
    section: quiz.section,
    domain: quiz.domain,
    route: quiz.route,
    seconds,
    modules: quiz.modules.map((module) => ({
      name: module.name,
      questions: module.questions,
      answers: module.answers,
      flags: module.flags,
      eliminated: module.eliminated,
      seconds: module.seconds,
      secondsSpent: module.secondsSpent,
      timeExpired: module.timeExpired,
    })),
  };
}

function formatAttemptDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Date unavailable' : date.toLocaleString();
}

export default function App() {
  const [catalog, setCatalog] = useState(null);
  const [catalogError, setCatalogError] = useState('');
  const [section, setSection] = useState('');
  const [domain, setDomain] = useState('');
  const [skill, setSkill] = useState('All skills');
  const [questionCount, setQuestionCount] = useState(20);
  const [screen, setScreen] = useState('setup');
  const [quiz, setQuiz] = useState(null);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [hideTimer, setHideTimer] = useState(false);
  const [timeUp, setTimeUp] = useState(false);
  const [reviewFilter, setReviewFilter] = useState('all');
  const [reviewModuleFilter, setReviewModuleFilter] = useState('all');
  const [reviewingQuestionIndex, setReviewingQuestionIndex] = useState(null);
  const [showQuestionGrid, setShowQuestionGrid] = useState(false);
  const [confirmation, setConfirmation] = useState(null);
  const [mathExplanations, setMathExplanations] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [attempts, setAttempts] = useState([]);
  const [attemptsLoaded, setAttemptsLoaded] = useState(false);
  const [attemptStoreError, setAttemptStoreError] = useState('');
  const [isSavingAttempt, setIsSavingAttempt] = useState(false);
  const [pendingAttempt, setPendingAttempt] = useState(null);
  const [scoreSavedNotice, setScoreSavedNotice] = useState('');
  const [viewingAttempt, setViewingAttempt] = useState(null);

  useEffect(() => {
    fetch('/data/catalog.json')
      .then((response) => {
        if (!response.ok) throw new Error(`Catalog request failed (${response.status})`);
        return response.json();
      })
      .then(setCatalog)
      .catch((cause) => setCatalogError(cause.message));
  }, []);

  useEffect(() => {
    let active = true;
    getAttempts()
      .then((savedAttempts) => {
        if (!active) return;
        setAttempts((current) => {
          const mergedAttempts = new Map(savedAttempts.map((attempt) => [attempt.id, attempt]));
          current.forEach((attempt) => mergedAttempts.set(attempt.id, attempt));
          return [...mergedAttempts.values()].sort(
            (a, b) => b.completedAt.localeCompare(a.completedAt),
          );
        });
        setAttemptStoreError('');
      })
      .catch((cause) => {
        if (active) setAttemptStoreError(cause.message || 'Local score history could not be loaded.');
      })
      .finally(() => {
        if (active) setAttemptsLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const sections = catalog?.sections ?? [];
  const activeSection = sections.find((item) => item.id === section);
  const activeDomain = activeSection?.domains.find((item) => item.name === domain);
  const isAllDomains = domain === ALL_DOMAINS;
  const availableSkills = activeDomain?.skills ?? [];
  const bankCount = isAllDomains ? activeSection?.count ?? 0 : activeDomain?.count ?? 0;
  const selectedSkill = availableSkills.find((item) => item.name === skill);
  const selectedSkillCount = selectedSkill?.count ?? bankCount;
  const questionLimit = selectedSkillCount;
  const minimumCount = isAllDomains
    ? Math.max(2, activeSection?.domains.length ?? 0)
    : 2;
  const selectedCount = questionLimit
    ? Math.min(questionLimit, Math.max(minimumCount, Math.floor(Number(questionCount) || minimumCount)))
    : 0;
  const selectionLabel = isAllDomains
    ? `${activeSection?.name ?? section} · ${ALL_DOMAINS}`
    : domain;

  useEffect(() => {
    if (screen !== 'quiz' || confirmation) return undefined;
    const timer = window.setInterval(() => {
      setSecondsLeft((current) => {
        if (current <= 1) {
          window.clearInterval(timer);
          setTimeUp(true);
          return 0;
        }
        return current - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [screen, quiz?.moduleIndex, confirmation]);

  useEffect(() => {
    if (!confirmation) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') setConfirmation(null);
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [confirmation]);

  const finishModule = useCallback((expired = false) => {
    setQuiz((current) => {
      if (!current) return current;
      const modules = current.modules.map((item, index) => (
        index === current.moduleIndex
          ? { ...item, timeExpired: expired, secondsSpent: item.seconds - secondsLeft }
          : item
      ));
      if (current.moduleIndex === 0) {
        const firstModule = modules[0];
        const route = countCorrect(firstModule) / firstModule.questions.length >= 0.6
          ? 'harder'
          : 'easier';
        const usedIds = new Set(current.usedIds);
        const coveredDomains = new Set(firstModule.questions.map((question) => question.domain));
        const requiredDomains = current.requiredDomains.filter((domain) => !coveredDomains.has(domain));
        const secondQuestions = sampleAdaptive(
          current.pool,
          current.secondModuleCount,
          route === 'harder' ? [0.1, 0.4, 0.5] : [0.5, 0.4, 0.1],
          usedIds,
          requiredDomains,
        );
        return { ...current, modules: [...modules, makeModule(secondQuestions, 'Module 2', current.section)], route, usedIds };
      }
      return { ...current, modules };
    });
    setScreen((currentScreen) => {
      if (currentScreen !== 'quiz') return currentScreen;
      return quiz?.moduleIndex === 0 ? 'break' : 'results';
    });
    setTimeUp(false);
  }, [quiz, secondsLeft]);

  useEffect(() => {
    if (timeUp && screen === 'quiz') finishModule(true);
  }, [timeUp, screen, finishModule]);

  const startQuiz = async () => {
    if (!activeSection || !domain) return;
    setLoading(true);
    setError('');
    setScoreSavedNotice('');
    try {
      let pool;
      let imageBank = null;
      const selectedDomains = isAllDomains
        ? activeSection.domains
        : activeSection.domains.filter((item) => item.name === domain);
      const selectedDomainNames = new Set(selectedDomains.map((item) => item.name));
      if (section === 'math') {
        const mathMeta = await fetch('/data/math/index.json');
        if (!mathMeta.ok) throw new Error(`Could not load Math question details (${mathMeta.status}).`);
        const metadata = await mathMeta.json();
        pool = metadata.questions.filter((question) => (
          selectedDomainNames.has(question.domain) && (skill === 'All skills' || question.skill === skill)
        ));
        const imageBanks = await Promise.all(selectedDomains.map(async (item) => {
          const response = await fetch(`/data/math/${item.file}-questions.json`);
          if (!response.ok) throw new Error(`Could not load Math questions (${response.status}).`);
          return response.json();
        }));
        imageBank = Object.assign({}, ...imageBanks);
        pool = pool.map((question) => ({ ...question, ...imageBank[question.id] }));
      } else {
        const response = await fetch('/data/sat_reading_and_writing_database.json');
        if (!response.ok) throw new Error(`Could not load Reading and Writing questions (${response.status}).`);
        const database = await response.json();
        pool = database.questions.filter((question) => (
          selectedDomainNames.has(question.domain) && (skill === 'All skills' || question.skill === skill)
        ));
      }

      if (pool.length < minimumCount) {
        throw new Error('There are not enough questions for these settings. Choose a different skill or domain.');
      }
      const count = Math.min(selectedCount, pool.length);
      const usedIds = new Set();
      const firstCount = Math.ceil(count / 2);
      const requiredDomains = isAllDomains ? shuffle([...selectedDomainNames]) : [];
      const firstRequiredDomains = requiredDomains.slice(0, firstCount);
      const firstQuestions = sampleAdaptive(
        pool,
        firstCount,
        [0.2, 0.6, 0.2],
        usedIds,
        firstRequiredDomains,
      );
      const modules = [makeModule(firstQuestions, 'Module 1', section)];
      setMathExplanations(null);
      setQuiz({
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        domain,
        section,
        requiredDomains,
        pool,
        usedIds: [...usedIds],
        modules,
        moduleIndex: 0,
        secondModuleCount: count - Math.ceil(count / 2),
        secondsSpent: 0,
      });
      setQuestionIndex(0);
      setSecondsLeft(modules[0].seconds);
      setTimeUp(false);
      setScreen('quiz');
    } catch (cause) {
      setError(cause.message || 'Questions could not be loaded. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const startSecondModule = () => {
    setQuiz((current) => ({ ...current, moduleIndex: 1 }));
    setQuestionIndex(0);
    setSecondsLeft(quiz.modules[1].seconds);
    setTimeUp(false);
    setScreen('quiz');
  };

  const currentModule = quiz?.modules[quiz.moduleIndex];
  const currentQuestion = currentModule?.questions[questionIndex];
  const currentAnswer = currentModule?.answers[questionIndex] ?? null;
  const answeredCount = currentModule?.answers.filter((answer) => answer !== null).length ?? 0;

  const updateModule = (updater) => {
    setQuiz((current) => {
      if (!current) return current;
      const modules = current.modules.map((module, index) => (
        index === current.moduleIndex ? updater(module) : module
      ));
      return { ...current, modules };
    });
  };

  const setAnswer = (answer) => updateModule((module) => {
    const answers = [...module.answers];
    answers[questionIndex] = answer;
    return { ...module, answers };
  });

  const toggleElimination = (letter) => updateModule((module) => {
    const eliminated = module.eliminated.map((letters) => [...letters]);
    const current = eliminated[questionIndex] ?? [];
    eliminated[questionIndex] = current.includes(letter)
      ? current.filter((item) => item !== letter)
      : [...current, letter];
    const answers = [...module.answers];
    if (eliminated[questionIndex].includes(letter) && answers[questionIndex] === letter) {
      answers[questionIndex] = null;
    }
    return { ...module, eliminated, answers };
  });

  const toggleFlag = () => updateModule((module) => {
    const flags = [...module.flags];
    flags[questionIndex] = !flags[questionIndex];
    return { ...module, flags };
  });

  const submitCurrentModule = () => {
    const uncompleted = currentModule.answers.filter((answer) => answer === null || answer === '').length;
    const flagged = currentModule.flags.filter(Boolean).length;
    const warnings = [
      uncompleted ? `${uncompleted} unanswered` : '',
      flagged ? `${flagged} marked for review` : '',
    ].filter(Boolean);
    if (warnings.length) {
      setConfirmation({
        title: 'Submit this module?',
        message: `There are ${warnings.join(' and ')}. Submit anyway?`,
        confirmLabel: 'Submit',
        action: 'submit',
      });
    } else {
      finishModule(false);
    }
  };

  const loadQuestionExplanation = useCallback(async (question) => {
    const reviewQuiz = viewingAttempt || quiz;
    const explanationSection = sections.find((item) => item.id === reviewQuiz?.section);
    if (reviewQuiz?.section !== 'math' || mathExplanations?.[question.id]?.explanation) return;
    const explanationDomain = explanationSection?.domains.find((item) => item.name === question.domain);
    if (!explanationDomain) throw new Error('The explanation for this question could not be located.');
    const response = await fetch(`/data/math/${explanationDomain.file}-explanations.json`);
    if (!response.ok) throw new Error(`Could not load the explanation (${response.status}).`);
    const explanationBank = await response.json();
    setMathExplanations((current) => ({ ...current, ...explanationBank }));
  }, [quiz?.section, viewingAttempt?.section, mathExplanations, sections]);

  const reviewQuiz = viewingAttempt || quiz;
  const resultItems = useMemo(() => (
    reviewQuiz?.modules.flatMap((module, moduleIndex) => module.questions.map((question, index) => ({
      question,
      answer: module.answers[index],
      correct: isCorrect(question, module.answers[index]),
      moduleIndex,
    }))) ?? []
  ), [reviewQuiz]);
  const moduleFilteredResults = reviewModuleFilter === 'all'
    ? resultItems
    : resultItems.filter((item) => item.moduleIndex === Number(reviewModuleFilter));
  const filteredResults = reviewFilter === 'wrong'
    ? moduleFilteredResults.filter((item) => !item.correct)
    : moduleFilteredResults;
  const totalCorrect = resultItems.filter((item) => item.correct).length;
  const totalSeconds = reviewQuiz?.modules.reduce(
    (total, module, index) => total + (
      module.secondsSpent
      ?? (index === reviewQuiz.moduleIndex && screen === 'quiz' ? module.seconds - secondsLeft : 0)
    ),
    0,
  ) ?? 0;

  const persistAttemptRecord = async (record) => {
    setIsSavingAttempt(true);
    try {
      const savedAttempt = await saveAttempt(record);
      setAttempts((current) => [
        savedAttempt,
        ...current.filter((attempt) => attempt.id !== savedAttempt.id),
      ]);
      setPendingAttempt(null);
      setAttemptStoreError('');
      setScoreSavedNotice('Your quiz result was saved to the Score tracker.');
      setViewingAttempt(null);
      setQuiz(null);
      setScreen('setup');
    } finally {
      setIsSavingAttempt(false);
    }
  };

  useEffect(() => {
    if (screen !== 'results' || !quiz || viewingAttempt || !quiz.id) return;
    const record = createAttemptRecord(quiz, totalSeconds);
    persistAttemptRecord(record).catch((cause) => {
      setPendingAttempt(record);
      setScreen('setup');
      setAttemptStoreError(cause.message || 'This result could not be saved on your device.');
    });
  }, [screen, quiz?.id, viewingAttempt, totalSeconds]);

  const retrySaveAttempt = () => {
    if (!pendingAttempt) return;
    persistAttemptRecord(pendingAttempt).catch((cause) => {
        setAttemptStoreError(cause.message || 'This result could not be saved on your device.');
      });
  };

  const resetSetup = () => {
    setScreen('setup');
    setQuiz(null);
    setViewingAttempt(null);
    setReviewingQuestionIndex(null);
    setError('');
    setMathExplanations(null);
    setShowQuestionGrid(false);
    setConfirmation(null);
  };
  const handleConfirmation = () => {
    const action = confirmation?.action;
    setConfirmation(null);
    if (action === 'exit') resetSetup();
    if (action === 'submit') finishModule(false);
    if (action === 'clear-history') {
      clearAttempts()
        .then(() => {
          setAttempts([]);
          setAttemptStoreError('');
        })
        .catch((cause) => {
          setAttemptStoreError(cause.message || 'Local score history could not be cleared.');
        });
    }
  };
  const requestExit = (message, confirmLabel) => {
    setConfirmation({
      title: 'Exit without saving?',
      message,
      confirmLabel,
      action: 'exit',
    });
  };
  const chooseSection = (nextSection) => {
    setSection(nextSection);
    setDomain('');
    setSkill('All skills');
    setError('');
  };
  const chooseDomain = (nextDomain, count) => {
    setDomain(nextDomain);
    setSkill('All skills');
    const nextMinimumCount = nextDomain === ALL_DOMAINS
      ? Math.max(2, activeSection?.domains.length ?? 0)
      : 2;
    setQuestionCount(Math.min(count, Math.max(nextMinimumCount, Number(questionCount) || nextMinimumCount)));
    setError('');
  };
  const chooseSkill = (nextSkill, count) => {
    setSkill(nextSkill);
    setQuestionCount(Math.min(count, Math.max(2, Number(questionCount) || 20)));
  };

  if (catalogError) {
    return <main className="setup-app"><section className="card loading-card"><h1>Could not load SAT Practice</h1><p>{catalogError}</p><button className="button" onClick={() => window.location.reload()}>Try again</button></section></main>;
  }
  if (!catalog) return <main className="setup-app"><section className="card loading-card">Loading your question bank…</section></main>;

  if (screen === 'quiz' && currentQuestion && currentModule) {
    return (
      <main className="exam">
        <header className="exam-header">
          <div className="exam-title"><strong>{currentQuestion.skill}</strong><span>{selectionLabel}{currentModule.name ? ` · ${currentModule.name}` : ''}</span></div>
          <div className="timer-block"><strong className={secondsLeft <= 60 ? 'timer low' : 'timer'}>{hideTimer ? '•:••' : formatTime(secondsLeft)}</strong><button className="text-button" onClick={() => setHideTimer((hidden) => !hidden)}>{hideTimer ? 'Show' : 'Hide'}</button></div>
          <button className="button button-outline" onClick={() => requestExit('Your answers in this quiz will be lost.', 'Exit quiz')}>Exit</button>
        </header>
        <div className="exam-progress"><span style={{ width: `${((questionIndex + 1) / currentModule.questions.length) * 100}%` }} /></div>
        <div className="exam-content">
          <section className="question-pane" aria-label="Question">
            {quiz.section === 'math'
              ? <QuestionImage src={currentQuestion.images?.question} alt="Math question" />
              : <ReadingQuestion question={currentQuestion} />}
          </section>
          <section className="answer-pane" aria-label="Answer">
            <div className="question-toolbar">
              <span className="question-number">Question {questionIndex + 1} of {currentModule.questions.length}</span>
              <button className={`text-button ${currentModule.flags[questionIndex] ? 'flagged' : ''}`} onClick={toggleFlag}>
                {currentModule.flags[questionIndex] ? '★ Marked for review' : '☆ Mark for review'}
              </button>
            </div>
            {quiz.section === 'math' ? (
              currentQuestion.type === 'fr'
                ? <label className="answer-label">Your answer<input className="free-response" value={currentAnswer ?? ''} onChange={(event) => setAnswer(event.target.value || null)} placeholder="Enter a number or fraction" /></label>
                : <div className="answer-options" role="radiogroup" aria-label="Answer choices">
                  {LETTERS.map((letter) => {
                    const eliminated = currentModule.eliminated[questionIndex]?.includes(letter);
                    return (
                      <div className="answer-choice-row" key={letter}>
                        <button
                          className={`answer-option ${currentAnswer === letter ? 'selected' : ''} ${eliminated ? 'eliminated' : ''}`}
                          onClick={() => !eliminated && setAnswer(letter)}
                        >
                          <b>{letter}</b><span className="choice-content"><QuestionImage src={currentQuestion.images?.choices?.[letter]} alt={`Choice ${letter}`} /></span>
                        </button>
                        <button
                          className={`eliminate-button ${eliminated ? 'undo' : ''}`}
                          type="button"
                          aria-label={`${eliminated ? 'Undo elimination of' : 'Eliminate'} option ${letter}`}
                          title={`${eliminated ? 'Undo' : 'Eliminate'} option ${letter}`}
                          onClick={() => toggleElimination(letter)}
                        >
                          {eliminated ? 'Undo' : '×'}
                        </button>
                      </div>
                    );
                  })}
                </div>
            ) : (
              <>
                <h1 className="prompt">{currentQuestion.goal ? `${currentQuestion.goal} ` : ''}{currentQuestion.prompt}</h1>
                <div className="answer-options" role="radiogroup" aria-label="Answer choices">
                  {LETTERS.map((letter) => {
                    const eliminated = currentModule.eliminated[questionIndex]?.includes(letter);
                    return (
                      <div className="answer-choice-row" key={letter}>
                        <button
                          className={`answer-option ${currentAnswer === letter ? 'selected' : ''} ${eliminated ? 'eliminated' : ''}`}
                          onClick={() => !eliminated && setAnswer(letter)}
                        >
                          <b>{letter}</b><span className="choice-content">{currentQuestion.choices[letter]}</span>
                        </button>
                        <button
                          className={`eliminate-button ${eliminated ? 'undo' : ''}`}
                          type="button"
                          aria-label={`${eliminated ? 'Undo elimination of' : 'Eliminate'} option ${letter}`}
                          title={`${eliminated ? 'Undo' : 'Eliminate'} option ${letter}`}
                          onClick={() => toggleElimination(letter)}
                        >
                          {eliminated ? 'Undo' : '×'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </section>
        </div>
        <footer className="exam-footer">
          <span>{answeredCount} of {currentModule.questions.length} answered</span>
          <div className="question-list-wrap">
            <button
              className="question-list-button"
              type="button"
              aria-expanded={showQuestionGrid}
              aria-haspopup="dialog"
              onClick={() => setShowQuestionGrid((visible) => !visible)}
            >
              <span>Question {questionIndex + 1} of {currentModule.questions.length}</span>
            </button>
            {showQuestionGrid && (
              <section className="question-list-dropdown" role="dialog" aria-label="Question list">
                <header><h2>{currentModule.name || 'Practice'} questions</h2></header>
                <p className="grid-legend"><span className="legend-dot answered" /> Answered <span className="legend-dot" /> Not answered <span className="legend-flag">★</span> Review</p>
                <div className="question-grid">{currentModule.questions.map((question, index) => (
                  <button key={question.id} className={`grid-question ${currentModule.answers[index] !== null ? 'answered' : ''} ${index === questionIndex ? 'current' : ''}`} aria-label={`Question ${index + 1}${currentModule.answers[index] !== null ? ', answered' : ', not answered'}${currentModule.flags[index] ? ', marked for review' : ''}`} onClick={() => {
                    setQuestionIndex(index);
                    setShowQuestionGrid(false);
                  }}>{index + 1}{currentModule.flags[index] && <span>★</span>}</button>
                ))}</div>
              </section>
            )}
          </div>
          <div className="footer-actions">
            <button className="button button-outline" disabled={questionIndex === 0} onClick={() => setQuestionIndex((index) => index - 1)}>Back</button>
            {questionIndex < currentModule.questions.length - 1
              ? <button className="button" onClick={() => setQuestionIndex((index) => index + 1)}>Next</button>
              : <button className="button" onClick={submitCurrentModule}>Submit module</button>}
          </div>
        </footer>
        {confirmation && <ConfirmationDialog
          title={confirmation.title}
          message={confirmation.message}
          confirmLabel={confirmation.confirmLabel}
          onCancel={() => setConfirmation(null)}
          onConfirm={handleConfirmation}
        />}
      </main>
    );
  }

  if (screen === 'break' && quiz) {
    return (
      <main className="page">
        <header className="topbar"><a className="brand" href="#" onClick={(event) => { event.preventDefault(); resetSetup(); }}>SAT Practice</a><span>Adaptive test</span></header>
        <section className="card break-card">
          <span className="eyebrow">MODULE 1 COMPLETE</span>
          <h1>Take a breath. Your next module is ready.</h1>
          <p>Based on your first module, Module 2 will be <strong>{quiz.route}</strong>. You’ll have {formatTime(quiz.modules[1].seconds)} to answer {quiz.modules[1].questions.length} questions.</p>
          <div className="card-actions"><button className="button button-outline" onClick={() => requestExit('Your Module 1 answers will be lost.', 'Exit practice')}>Exit practice</button><button className="button" onClick={startSecondModule}>Start module 2</button></div>
        </section>
        {confirmation && <ConfirmationDialog
          title={confirmation.title}
          message={confirmation.message}
          confirmLabel={confirmation.confirmLabel}
          onCancel={() => setConfirmation(null)}
          onConfirm={handleConfirmation}
        />}
      </main>
    );
  }

  if (screen === 'tracker') {
    const trackerTotals = attempts.reduce((total, attempt) => {
      const stats = getAttemptStats(attempt);
      return {
        correct: total.correct + stats.correct,
        questions: total.questions + stats.total,
        answered: total.answered + stats.answered,
      };
    }, { correct: 0, questions: 0, answered: 0 });
    const trackerAccuracy = trackerTotals.questions
      ? Math.round((trackerTotals.correct / trackerTotals.questions) * 100)
      : 0;
    return (
      <main className="page">
        <header className="topbar">
          <a className="brand" href="#" onClick={(event) => { event.preventDefault(); resetSetup(); }}>SAT Practice</a>
          <button className="text-button" onClick={() => { setViewingAttempt(null); setReviewingQuestionIndex(null); setScreen('setup'); }}>Back to practice</button>
        </header>
        <section className="results-summary">
          <span className="eyebrow">YOUR PROGRESS</span>
          <h1>Score tracker</h1>
          <div className="stats-grid">
            <Stat label="Completed quizzes" value={attempts.length} />
            <Stat label="Questions answered" value={`${trackerTotals.answered}/${trackerTotals.questions}`} />
            <Stat label="Overall accuracy" value={`${trackerAccuracy}%`} />
          </div>
          <p className="route-note">Your score history is saved only in this browser on this device. No account is needed.</p>
        </section>
        {attemptStoreError && <p className="error-message" role="alert">{attemptStoreError}</p>}
        {!attemptsLoaded
          ? <section className="card loading-card">Loading your saved results…</section>
          : attempts.length === 0
            ? <section className="card all-correct">Your completed quizzes will appear here. Finish a practice test to start tracking your scores.</section>
            : (
              <section className="attempt-list" aria-label="Saved quiz results">
                {attempts.map((attempt) => {
                  const stats = getAttemptStats(attempt);
                  const attemptSection = sections.find((item) => item.id === attempt.section);
                  const attemptLabel = attempt.domain === ALL_DOMAINS
                    ? `${attemptSection?.name ?? attempt.section} · ${ALL_DOMAINS}`
                    : `${attemptSection?.name ?? attempt.section} · ${attempt.domain}`;
                  return (
                    <article className="card attempt-card" key={attempt.id}>
                      <header>
                        <div><h2>{attemptLabel}</h2><span>{formatAttemptDate(attempt.completedAt)}</span></div>
                        <strong>{stats.accuracy}%</strong>
                      </header>
                      <div className="attempt-stats">
                        <span><strong>Score</strong> {stats.correct}/{stats.total}</span>
                        <span><strong>Answered</strong> {stats.answered}/{stats.total}</span>
                        <span><strong>Time</strong> {formatTime(attempt.seconds)}</span>
                      </div>
                      <button className="button button-outline" onClick={() => {
                        setViewingAttempt(attempt);
                        setMathExplanations(null);
                        setReviewFilter('all');
                        setReviewModuleFilter('all');
                        setReviewingQuestionIndex(null);
                        setError('');
                        setScreen('review');
                      }}>Review this quiz</button>
                    </article>
                  );
                })}
              </section>
            )}
        {attempts.length > 0 && <div className="results-actions">
          <button className="button button-outline" onClick={() => setConfirmation({
            title: 'Clear saved score history?',
            message: 'This will permanently remove all quiz results saved in this browser.',
            confirmLabel: 'Clear history',
            action: 'clear-history',
          })}>Clear history</button>
        </div>}
        {confirmation && <ConfirmationDialog
          title={confirmation.title}
          message={confirmation.message}
          confirmLabel={confirmation.confirmLabel}
          onCancel={() => setConfirmation(null)}
          onConfirm={handleConfirmation}
        />}
      </main>
    );
  }

  if (screen === 'review' && viewingAttempt) {
    const attemptStats = getAttemptStats(viewingAttempt);
    const difficultyStats = getDifficultyStats(resultItems);
    const resultMathImages = Object.fromEntries(viewingAttempt.modules.flatMap((module) => (
      module.questions.filter((question) => question.images).map((question) => [question.id, question.images])
    )));
    const attemptSection = sections.find((item) => item.id === viewingAttempt.section);
    const attemptLabel = viewingAttempt.domain === ALL_DOMAINS
      ? `${attemptSection?.name ?? viewingAttempt.section} · ${ALL_DOMAINS}`
      : `${attemptSection?.name ?? viewingAttempt.section} · ${viewingAttempt.domain}`;
    const statusFor = (item) => item.correct ? 'Correct' : item.answer === null || item.answer === '' ? 'Unanswered' : 'Incorrect';
    return (
      <main className="page">
        <header className="topbar">
          <a className="brand" href="#" onClick={(event) => { event.preventDefault(); resetSetup(); }}>SAT Practice</a>
          <span>{attemptLabel} · Score details</span>
          <button className="text-button" onClick={() => { setReviewingQuestionIndex(null); setScreen('tracker'); }}>Score tracker</button>
        </header>
        <section className="results-summary score-details-summary">
          <span className="eyebrow">SAVED PRACTICE RESULT · {formatAttemptDate(viewingAttempt.completedAt)}</span>
          <h1>{attemptLabel}</h1>
          <div className="stats-grid">
            <Stat label="Total questions" value={attemptStats.total} />
            <Stat label="Correct answers" value={attemptStats.correct} />
            <Stat label="Incorrect / unanswered" value={attemptStats.total - attemptStats.correct} />
          </div>
        </section>
        <section className="difficulty-card" aria-label="Accuracy by difficulty">
          <h2>Accuracy by difficulty</h2>
          <div className="difficulty-list">
            {difficultyStats.map((item) => (
              <div key={item.difficulty}>
                <span className={`difficulty-pill ${item.difficulty.toLowerCase()}`}>{item.difficulty}</span>
                <span><strong>{item.correct}/{item.total}</strong> correct <strong>· {item.accuracy}%</strong></span>
              </div>
            ))}
          </div>
        </section>
        <div className="score-detail-controls">
          <div className="review-tabs" aria-label="Filter by module">
            <button className={reviewModuleFilter === 'all' ? 'filter active' : 'filter'} onClick={() => { setReviewModuleFilter('all'); setReviewingQuestionIndex(null); }}>All questions</button>
            {viewingAttempt.modules.map((module, index) => (
              <button key={module.name} className={reviewModuleFilter === String(index) ? 'filter active' : 'filter'} onClick={() => { setReviewModuleFilter(String(index)); setReviewingQuestionIndex(null); }}>{module.name}</button>
            ))}
          </div>
          <div className="filter-buttons">
            <button className={reviewFilter === 'all' ? 'filter active' : 'filter'} onClick={() => { setReviewFilter('all'); setReviewingQuestionIndex(null); }}>All</button>
            <button className={reviewFilter === 'wrong' ? 'filter active' : 'filter'} onClick={() => { setReviewFilter('wrong'); setReviewingQuestionIndex(null); }}>Missed ({moduleFilteredResults.filter((item) => !item.correct).length})</button>
          </div>
        </div>
        <div className="score-table-wrap">
          <table className="score-table">
            <thead><tr><th>Question</th><th>Module</th><th>Domain</th><th>Your answer</th><th>Result</th><th>Review</th></tr></thead>
            <tbody>{filteredResults.map((item, index) => {
              const status = statusFor(item);
              return (
                <tr key={`${item.question.id}-${item.moduleIndex}-${index}`}>
                  <td>{resultItems.indexOf(item) + 1}</td>
                  <td>{viewingAttempt.modules[item.moduleIndex].name}</td>
                  <td>{item.question.domain}</td>
                  <td>{item.answer === null || item.answer === '' ? 'Omitted' : item.answer}</td>
                  <td><span className={`result-pill ${item.correct ? 'correct' : status === 'Incorrect' ? 'incorrect' : 'unanswered'}`}>{status}</span></td>
                  <td><button className="review-link" onClick={() => setReviewingQuestionIndex(index)}>Review</button></td>
                </tr>
              );
            })}</tbody>
          </table>
          {filteredResults.length === 0 && <div className="card all-correct">No questions match this filter.</div>}
        </div>
        {reviewingQuestionIndex !== null && filteredResults[reviewingQuestionIndex] && (
          <QuestionReviewDialog
            key={`${filteredResults[reviewingQuestionIndex].question.id}-${reviewingQuestionIndex}`}
            item={filteredResults[reviewingQuestionIndex]}
            index={resultItems.indexOf(filteredResults[reviewingQuestionIndex]) + 1}
            total={resultItems.length}
            section={viewingAttempt.section}
            mathImages={resultMathImages}
            mathExplanations={mathExplanations}
            onLoadExplanation={loadQuestionExplanation}
            onClose={() => setReviewingQuestionIndex(null)}
            onPrevious={() => setReviewingQuestionIndex((current) => Math.max(0, current - 1))}
            onNext={() => setReviewingQuestionIndex((current) => Math.min(filteredResults.length - 1, current + 1))}
            canGoPrevious={reviewingQuestionIndex > 0}
            canGoNext={reviewingQuestionIndex < filteredResults.length - 1}
          />
        )}
      </main>
    );
  }

  return (
    <main className="setup-app">
      <header className="exam-header setup-header">
        <div className="exam-title"><strong>SAT Practice</strong><span>Choose a section, a domain or the full section, then set your quiz length</span></div>
        <div />
        <span className="question-total">{catalog.total.toLocaleString()} questions</span>
      </header>
      <div className="setup-body">
        <div className="setup-content">
          <div className="tracker-entry"><button className="text-button" disabled={isSavingAttempt} onClick={() => setScreen('tracker')}>Score tracker <span>({attempts.length})</span></button></div>
          {isSavingAttempt && <p className="route-note" role="status">Saving your quiz result to the Score tracker…</p>}
          {scoreSavedNotice && <p className="route-note" role="status">{scoreSavedNotice}</p>}
          {attemptStoreError && <p className="error-message" role="alert">{attemptStoreError}{pendingAttempt && <> <button className="text-button" disabled={isSavingAttempt} onClick={retrySaveAttempt}>{isSavingAttempt ? 'Saving…' : 'Retry saving'}</button></>}</p>}
          <section className="setup-section">
            <div className="setup-heading"><span className="step-number">1</span><h2>Section</h2></div>
            <div className="section-cards">
              {sections.map((item) => (
                <button key={item.id} className={`section-card pickc ${section === item.id ? 'chosen' : ''}`} onClick={() => chooseSection(item.id)} aria-pressed={section === item.id}>
                  <span className="rad">{section === item.id && <i />}</span>
                  <span className="section-card-copy"><strong>{item.name}</strong><small>{item.count.toLocaleString()} questions</small></span>
                </button>
              ))}
            </div>
          </section>
          {activeSection && <section className="setup-section">
            <div className="setup-heading"><span className="step-number">2</span><h2>Domain</h2></div>
            <div className="domain-grid">
              <button key={ALL_DOMAINS} className={`domain-card pickc ${isAllDomains ? 'chosen' : ''}`} onClick={() => chooseDomain(ALL_DOMAINS, activeSection.count)} aria-pressed={isAllDomains}>
                <span className="rad">{isAllDomains && <i />}</span>
                <span><strong>All domains</strong><small>{activeSection.count.toLocaleString()} questions · full section</small></span>
              </button>
              {activeSection.domains.map((item) => (
                <button key={item.name} className={`domain-card pickc ${domain === item.name ? 'chosen' : ''}`} disabled={!item.count} onClick={() => chooseDomain(item.name, item.count)} aria-pressed={domain === item.name}>
                  <span className="rad">{domain === item.name && <i />}</span>
                  <span><strong>{item.name}</strong><small>{item.count.toLocaleString()} questions</small></span>
                </button>
              ))}
            </div>
          </section>}
          {domain && <section className="setup-section">
            <div className="setup-heading"><span className="step-number">3</span><h2>Quiz settings</h2></div>
            <div className="settings-card">
              {activeDomain && <div className="setting-block">
                <span className="setting-label">Skill</span>
                <div className="pills"><button className={skill === 'All skills' ? 'pill selected' : 'pill'} onClick={() => chooseSkill('All skills', bankCount)}>All skills ({bankCount})</button>{availableSkills.map((item) => <button key={item.name} className={skill === item.name ? 'pill selected' : 'pill'} onClick={() => chooseSkill(item.name, item.count)}>{item.name} ({item.count})</button>)}</div>
              </div>}
              {isAllDomains && <p className="section-test-note">Questions will be selected across every domain in {activeSection.name}.</p>}
              <div className="setting-grid">
                <div className="setting-block question-count"><span className="setting-label">Number of questions</span><div className="count-input"><input type="number" min={minimumCount} max={questionLimit} step="1" value={questionCount} onChange={(event) => setQuestionCount(event.target.value)} onBlur={() => setQuestionCount(selectedCount)} /><span>of {questionLimit}</span></div></div>
              </div>
              <p className="timing-note">Adaptive test: two timed modules. Your Module 1 result adjusts the difficulty of Module 2. Reading &amp; Writing allows 71 seconds per question; Math allows 95 seconds per question.</p>
              {error && <p className="error-message" role="alert">{error}</p>}
            </div>
          </section>}
        </div>
      </div>
      <footer className="exam-footer setup-footer">
        <span>{activeSection ? `${activeSection.name}${domain ? ` › ${isAllDomains ? ALL_DOMAINS : activeDomain?.name}` : ''}` : 'Select a section'}</span>
        <span>{domain ? `${selectedCount} questions · 2 modules` : ''}</span>
        <div className="footer-actions"><button className="button" disabled={!domain || questionLimit < minimumCount || loading || isSavingAttempt || Boolean(pendingAttempt)} onClick={startQuiz}>{loading ? 'Loading…' : 'Start'}</button></div>
      </footer>
    </main>
  );
}

function QuestionReviewDialog({
  item,
  index,
  total,
  section,
  mathImages,
  mathExplanations,
  onLoadExplanation,
  onClose,
  onPrevious,
  onNext,
  canGoPrevious,
  canGoNext,
}) {
  const [showExplanation, setShowExplanation] = useState(false);
  const [explanationLoading, setExplanationLoading] = useState(false);
  const [explanationError, setExplanationError] = useState('');
  const { question, answer, correct } = item;
  const mathImage = mathImages?.[question.id] || question.images;
  const explanationImage = mathExplanations?.[question.id]?.explanation;
  const status = correct ? 'Correct' : answer === null || answer === '' ? 'Unanswered' : 'Incorrect';

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const toggleExplanation = async () => {
    if (showExplanation) {
      setShowExplanation(false);
      return;
    }
    setShowExplanation(true);
    setExplanationError('');
    if (section !== 'math' || explanationImage) return;
    setExplanationLoading(true);
    try {
      await onLoadExplanation(question);
    } catch (cause) {
      setExplanationError(cause.message || 'The explanation could not be loaded.');
    } finally {
      setExplanationLoading(false);
    }
  };

  return (
    <div className="question-review-overlay" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className="question-review-dialog" role="dialog" aria-modal="true" aria-labelledby="question-review-title">
        <header className="question-review-header">
          <div>
            <h2 id="question-review-title">{section === 'math' ? 'Math' : 'Reading & Writing'}: Question {index}</h2>
            <span className={`result-pill ${correct ? 'correct' : status === 'Incorrect' ? 'incorrect' : 'unanswered'}`}>{status}</span>
          </div>
          <button className="text-button" aria-label="Close question review" autoFocus onClick={onClose}>×</button>
        </header>
        <div className="question-review-content">
          <div className="question-review-layout">
            <section className="question-review-question" aria-label="Question and answer choices">
              {section === 'math' ? (
                <>
                  <QuestionImage src={mathImage?.question} alt="Math question" />
                  {question.type === 'mc' && <div className="review-modal-choices">{LETTERS.map((letter) => {
                    const isWrongAnswer = showExplanation && answer === letter && !correct;
                    return (
                      <div className={`review-modal-choice ${answer === letter ? 'your-answer' : ''} ${isWrongAnswer ? 'answer-wrong' : ''}`} key={letter}>
                        <strong>{letter}.</strong><QuestionImage src={mathImage?.choices?.[letter]} alt={`Choice ${letter}`} />
                        {answer === letter && <span>Your answer</span>}
                      </div>
                    );
                  })}</div>}
                </>
              ) : (
                <>
                  <ReadingQuestion question={question} />
                  <p className="review-prompt">{question.goal ? `${question.goal} ` : ''}{question.prompt}</p>
                  <div className="review-modal-choices">{LETTERS.map((letter) => {
                    const isWrongAnswer = showExplanation && answer === letter && !correct;
                    return (
                      <div className={`review-modal-choice ${answer === letter ? 'your-answer' : ''} ${isWrongAnswer ? 'answer-wrong' : ''}`} key={letter}>
                        <strong>{letter}.</strong><span>{question.choices[letter]}</span>
                        {answer === letter && <small>Your answer</small>}
                      </div>
                    );
                  })}</div>
                </>
              )}
              {question.type === 'fr' && <p className="review-your-answer"><strong>Your answer:</strong> {answer === null || answer === '' ? 'Omitted' : answer}</p>}
            </section>
            {showExplanation && (
              <section className="revealed-explanation question-review-explanation" aria-live="polite">
                <h3>Correct answer{question.type === 'fr' && question.answers?.length > 1 ? 's' : ''}</h3>
                <p>{question.type === 'fr' ? (question.answers || []).join(', ') : `${question.answer}${section === 'reading-writing' ? `. ${question.choices[question.answer]}` : ''}`}</p>
                <h3>Explanation</h3>
                {explanationLoading
                  ? <p>Loading explanation…</p>
                  : explanationError
                    ? <p className="error-message" role="alert">{explanationError}</p>
                    : section === 'math'
                      ? explanationImage
                        ? <QuestionImage src={explanationImage} alt="Question explanation" />
                        : <p>No explanation is available for this question.</p>
                      : <p>{question.rationale || 'No explanation is available for this question.'}</p>}
              </section>
            )}
          </div>
        </div>
        <footer className="question-review-footer">
          <button className="button button-outline" aria-expanded={showExplanation} onClick={toggleExplanation} disabled={explanationLoading}>
            {showExplanation ? 'Hide explanation' : 'Explanation'}
          </button>
          <div>
            <button className="button button-outline" disabled={!canGoPrevious} onClick={onPrevious}>Previous</button>
            <button className="button" disabled={!canGoNext} onClick={onNext}>Next</button>
          </div>
        </footer>
      </section>
    </div>
  );
}

function SectionHeading({ number, title }) {
  return <div className="section-heading"><span className="step-number">{number}</span><h2>{title}</h2></div>;
}

function ConfirmationDialog({ title, message, confirmLabel, onCancel, onConfirm }) {
  return (
    <div className="confirmation-overlay" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onCancel();
    }}>
      <section
        className="confirmation-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirmation-title"
        aria-describedby="confirmation-message"
      >
        <h2 id="confirmation-title">{title}</h2>
        <p id="confirmation-message">{message}</p>
        <div className="confirmation-actions">
          <button className="button button-outline" autoFocus onClick={onCancel}>Cancel</button>
          <button className="button" onClick={onConfirm}>{confirmLabel}</button>
        </div>
      </section>
    </div>
  );
}

function Stat({ label, value }) {
  return <div className="stat"><span>{label}</span><strong>{value}</strong></div>;
}

function ReadingQuestion({ question }) {
  return (
    <div className="reading-question">
      {question.figure?.data && <QuestionImage src={question.figure.data} alt={question.figure.text || 'Question figure'} className="figure-image" />}
      {question.notes
        ? <><p className="notes-intro">While researching a topic, a student has taken the following notes:</p><ul>{question.notes.map((note, index) => <li key={index}>{note}</li>)}</ul></>
        : <p className="passage"><QuestionText text={question.passage || ''} /></p>}
    </div>
  );
}
