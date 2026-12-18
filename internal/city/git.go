package city

import (
	"context"
	"time"

	"github.com/olliejudge/orion/internal/model"
)

// GitSource is Orion's map: a repo.Engine or repo.Workspace.
type GitSource interface {
	Snapshot() model.Snapshot
	Subscribe() (<-chan model.Patch, func())
}

// gitIndex maps worktrees to their project name and branch.
type gitIndex struct {
	names     map[string]string // repo key → name
	single    string            // the repo's name when one repo is served
	worktrees map[model.WorktreeID]model.Worktree
}

func (g *gitIndex) setRepos(s model.Snapshot) []string {
	g.names = map[string]string{}
	var out []string
	if len(s.Repos) == 0 {
		g.single = s.Repo.Name
		return []string{s.Repo.Name}
	}
	g.single = ""
	for _, r := range s.Repos {
		g.names[r.Key] = r.Name
		out = append(out, r.Name)
	}
	return out
}

func (g *gitIndex) setWorktrees(ws []model.Worktree) {
	g.worktrees = make(map[model.WorktreeID]model.Worktree, len(ws))
	for _, w := range ws {
		g.worktrees[w.ID] = w
	}
}

func (g *gitIndex) events(acts []model.Activity) []GitEvent {
	var out []GitEvent
	for _, a := range acts {
		if a.Kind != "commit" && a.Kind != "merge" {
			continue
		}
		w := g.worktrees[a.Worktree]
		name := g.single
		if name == "" {
			name = g.names[w.Repo]
		}
		if name == "" {
			continue
		}
		out = append(out, GitEvent{TS: a.TS, Kind: a.Kind, Project: name, Branch: w.Branch, Sha: a.Sha, Subject: a.Subject, Files: a.Files})
	}
	return out
}

// FollowGit feeds f the projects src maps and the commits and merges it
// sees, until ctx is done. Past activity in a snapshot is not replayed.
func FollowGit(ctx context.Context, src GitSource, f *Feed) {
	var g gitIndex
	for ctx.Err() == nil {
		ch, cancel := src.Subscribe()
		s := src.Snapshot()
		f.SetProjects(g.setRepos(s))
		g.setWorktrees(s.Worktrees)
		func() {
			defer cancel()
			for {
				select {
				case <-ctx.Done():
					return
				case p, ok := <-ch:
					if !ok {
						return // dropped or reloaded: take a fresh snapshot
					}
					if p.Seq <= s.Seq {
						continue
					}
					if p.Repos != nil {
						s.Repos = p.Repos
						f.SetProjects(g.setRepos(s))
					}
					if p.Worktrees != nil {
						g.setWorktrees(p.Worktrees)
					}
					f.AddGit(g.events(p.Activity))
				}
			}
		}()
		select { // never spin if the source keeps closing at once
		case <-ctx.Done():
		case <-time.After(100 * time.Millisecond):
		}
	}
}
