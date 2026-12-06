/* rt_tasks.c : démonstration du module rt_tasks.h (É4).
   - T5 (décision) et T1 (vols) périodiques, avec deadline vérifiée
   - T4 (allocation de porte) sporadique, déclenchée par T1 tous les 5 jobs
   - T7 (analyse historique) apériodique en arrière-plan, priorité la plus basse
   - alerte critique (deadline 50 ms) : panne de porte simulée, ou dépassement de T5

   ./bin/rt_tasks                 normal
   taskset -c 0 ./bin/rt_tasks    un seul coeur (T7 se bat pour le CPU)
   sudo taskset -c 0 ./bin/rt_tasks rt          SCHED_FIFO : T7 ne gêne plus personne
   ./bin/rt_tasks overload        C de T5, T1 et T4 multiplié par 3 : dépassements + alertes */
#include "rt_tasks.h"
#define DURATION_S 3

static double scale = 1.0;
static rt_task_t T4;

static void work(rt_task_t *t, long ev, void *arg){ (void)ev; (void)arg; busy_ms(t->C); }

static void t1_work(rt_task_t *t, long ev, void *arg){
  work(t, ev, arg);
  if (ev % 5 == 4) rt_release(&T4, ev);                         /* un retard détecté */
  if (ev == 10) rt_alert_raise(ev, "porte G12 en panne (simulée)");
}

static void t7_work(rt_task_t *t, long ev, void *arg){ (void)t; (void)ev; (void)arg; busy_ms(5); }

int main(int argc, char **argv){
  int rt = 0;
  for (int i = 1; i < argc; i++) {
    if (!strcmp(argv[i], "rt")) rt = 1;
    if (!strcmp(argv[i], "overload")) scale = 3.0;
  }
  rt_task_t T5 = { .name = "T5_decision", .node = "C", .kind = RT_PERIODIC, .P = 50, .C = 20, .D = 50,
                   .prio = 90, .critical = true, .fn = work };
  rt_task_t T1 = { .name = "T1_vols", .node = "A", .kind = RT_PERIODIC, .P = 100, .C = 15, .D = 100,
                   .prio = 80, .verbose = true, .fn = t1_work };
  T4 = (rt_task_t){ .name = "T4_portes", .node = "C", .kind = RT_SPORADIC, .P = 100, .C = 40, .D = 100,
                    .prio = 85, .verbose = true, .fn = work };
  rt_task_t T7 = { .name = "T7_historique", .node = "cloud", .kind = RT_APERIODIC, .P = 0, .C = 5, .D = 0,
                   .fn = t7_work };
  T5.C *= scale; T1.C *= scale; T4.C *= scale;   /* surcharge : C affiché = C réel */
  rt_task_t *all[] = { &T5, &T1, &T4, &T7 };
  int n = 4;

  printf("== démo rt_tasks : %s, C x%.0f, %d s\n", rt ? "SCHED_FIFO" : "ordonnanceur normal", scale, DURATION_S);
  if (rt_alert_start("C", rt)) return 1;
  for (int i = 0; i < n; i++) if (rt_start(all[i], rt)) return 1;

  struct timespec d = { DURATION_S, 0 }; nanosleep(&d, NULL);

  for (int i = 0; i < n; i++) rt_stop(all[i]);
  rt_alert_stop();
  printf("\n");
  rt_report(all, n, stdout);
  printf("alertes critiques : %ld (dépassées : %ld)\n", RT_ALERT.jobs, RT_ALERT.miss);
  return 0;
}
