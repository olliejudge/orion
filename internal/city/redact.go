package city

import "slices"

// The public view is built by copying each entity and dropping its Private
// detail. Every field outside Private holds only ids (opaque hashes), names
// of machines, projects and bots, agent types, states, counts, PR numbers
// and times: never task text, prompts, branches, paths, titles or subjects.
// redact_test.go checks this with marker strings in every private input.

func publicEntities(e Entities) Entities {
	out := Entities{
		Machines:   slices.Clone(e.Machines),
		Projects:   make([]Project, len(e.Projects)),
		Bots:       slices.Clone(e.Bots),
		Workspaces: make([]Workspace, len(e.Workspaces)),
		Agents:     make([]Agent, len(e.Agents)),
	}
	for i, p := range e.Projects {
		p.Sources = slices.Clone(p.Sources)
		out.Projects[i] = p
	}
	for i, w := range e.Workspaces {
		w.Private = nil
		if w.PR != nil {
			pr := *w.PR
			w.PR = &pr
		}
		out.Workspaces[i] = w
	}
	for i, a := range e.Agents {
		a.Private = nil
		out.Agents[i] = a
	}
	return out
}

func publicEvents(evs []Event) []Event {
	out := make([]Event, len(evs))
	for i, e := range evs {
		e.Private = nil
		out[i] = e
	}
	return out
}

// Public returns s redacted for the public view.
func (s Snapshot) Public() Snapshot {
	s.View = ViewPublic
	s.Entities = publicEntities(s.Entities)
	s.Events = publicEvents(s.Events)
	return s
}

// Public returns d redacted for the public view.
func (d Delta) Public() Delta {
	d.View = ViewPublic
	d.Upsert = publicEntities(d.Upsert)
	d.Events = publicEvents(d.Events)
	return d
}
