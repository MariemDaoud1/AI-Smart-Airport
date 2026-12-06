/* periodic.c : mesure des 3 tâches périodiques (étape 5 du guide, É4).
   Tâches triées par période croissante = priorité RM décroissante.
   Le max mesuré de la réponse donne une estimation du WCET (tableau des tâches).

   ./bin/periodic                         plusieurs coeurs
   taskset -c 0 ./bin/periodic            un seul coeur : les tâches se disputent le CPU
   sudo taskset -c 0 ./bin/periodic rt    un seul coeur + SCHED_FIFO (priorités RM)
   ./bin/periodic overload                T5 passe à C=45 ms : U > 1, dépassements */
#include "rt_tasks.h"
#define DURATION_S 5

static void work(rt_task_t *t, long ev, void *arg){ (void)ev; (void)arg; busy_ms(t->C); }

int main(int argc, char **argv){
  int rt = 0, over = 0;
  for (int i = 1; i < argc; i++) {
    if (!strcmp(argv[i], "rt")) rt = 1;
    if (!strcmp(argv[i], "overload")) over = 1;
  }
  rt_task_t T[] = {
    { .name = "T5_decision", .node = "C", .kind = RT_PERIODIC, .P = 50,  .C = over ? 45 : 20, .D = 50 },
    { .name = "T1_vols",     .node = "A", .kind = RT_PERIODIC, .P = 100, .C = 15, .D = 100 },
    { .name = "T2_files",    .node = "A", .kind = RT_PERIODIC, .P = 500, .C = 30, .D = 500 },
  };
  int n = sizeof T / sizeof T[0];
  rt_task_t *all[3];
  for (int i = 0; i < n; i++) {
    T[i].prio = 80 - 10 * i;                       /* RM : plus petite période = plus prioritaire */
    T[i].max_jobs = DURATION_S * 1000 / T[i].P;
    T[i].fn = work;
    all[i] = &T[i];
  }
  printf("== periodic : %s%s, %d s\n", rt ? "SCHED_FIFO" : "ordonnanceur normal",
         over ? ", surcharge" : "", DURATION_S);
  for (int i = 0; i < n; i++) if (rt_start(&T[i], rt)) return 1;
  for (int i = 0; i < n; i++) pthread_join(T[i].th, NULL);
  rt_report(all, n, stdout);
  return 0;
}
